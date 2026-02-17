/**
 * content/gmail-content.js
 *
 * Step 3 — Polls Gmail every 5 s for a trade-report email from BitBNS.
 * When found: opens the email, extracts the CSV attachment or download link,
 * stores it in chrome.storage.local, and opens the KoinX upload page.
 *
 * Injected by background.js when the user lands on mail.google.com and
 * state.step === 3.  overlay.js is injected first.
 */

(function () {
  // ── Injection guard ───────────────────────────────────────────────────────
  if (window.__koinxGmailInjected) return;
  window.__koinxGmailInjected = true;

  // ── Constants ─────────────────────────────────────────────────────────────

  // Max polling time = 8 minutes (96 × 5 s)
  const MAX_POLLS = 96;

  // Sender/subject hints and KoinX URL are read from job state at runtime
  // (populated from registry.js when the job started) — no hardcoding here.
  // This makes gmail-content.js reusable across ALL exchanges.

  // ── Storage helpers ───────────────────────────────────────────────────────

  function getState() {
    return new Promise((resolve) => {
      chrome.storage.local.get('koinxJob', (r) => resolve(r.koinxJob || { step: 0 }));
    });
  }

  function setState(patch) {
    return new Promise((resolve) => {
      chrome.storage.local.get('koinxJob', (r) => {
        const next = { ...(r.koinxJob || {}), ...patch, updatedAt: Date.now() };
        chrome.storage.local.set({ koinxJob: next }, resolve);
      });
    });
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ── DOM utilities ─────────────────────────────────────────────────────────

  function waitForElement(selector, timeout = 12000) {
    return new Promise((resolve, reject) => {
      const el = document.querySelector(selector);
      if (el) return resolve(el);

      const observer = new MutationObserver(() => {
        const found = document.querySelector(selector);
        if (found) {
          observer.disconnect();
          clearTimeout(timer);
          resolve(found);
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });

      const timer = setTimeout(() => {
        observer.disconnect();
        reject(new Error(`Timeout waiting for: ${selector}`));
      }, timeout);
    });
  }

  // ── Email scanning ────────────────────────────────────────────────────────

  /**
   * Attempt to read the send timestamp from a Gmail inbox row.
   * Gmail stores the full date in a title="" attribute on the date cell.
   * Returns ms-since-epoch, or null if unparseable.
   */
  function parseRowTimestamp(row) {
    const dateEl = row.querySelector(
      '.xW span[title], td.xW span, td.xW > span, [data-tooltip], .bqe[title]'
    );
    const title = (dateEl?.getAttribute('title') || dateEl?.getAttribute('data-tooltip') || '').trim();
    if (!title) return null;

    // Try full date parse first ("Mon, Feb 10, 2026, 2:30 PM")
    const full = new Date(title);
    if (!isNaN(full.getTime())) return full.getTime();

    // Gmail shows time-only for today's emails ("3:45 PM" or "15:45")
    // Treat these as today's date at that time.
    const timeMatch = title.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (timeMatch) {
      const now = new Date();
      let h = parseInt(timeMatch[1], 10);
      const m = parseInt(timeMatch[2], 10);
      const meridiem = (timeMatch[4] || '').toUpperCase();
      if (meridiem === 'PM' && h !== 12) h += 12;
      if (meridiem === 'AM' && h === 12) h = 0;
      now.setHours(h, m, 0, 0);
      return now.getTime();
    }

    return null;
  }

  /**
   * Build a stable text key for an email row so we can recognise it across polls.
   * Used to remember which rows were already in the inbox before the job started.
   */
  function rowKey(row) {
    return (
      row.getAttribute('data-legacy-thread-id') ||
      row.getAttribute('data-thread-id') ||
      row.getAttribute('id') ||
      // Fallback: sender + subject text (first 100 chars)
      row.textContent.slice(0, 100).trim()
    );
  }

  /**
   * Scan visible email rows and return the first one that looks like a
   * trade-report email from this exchange, or null.
   *
   * @param {string[]}  senderHints  - lowercase fragments to match against sender address
   * @param {string[]}  subjectHints - lowercase fragments to match against subject
   * @param {number}    startedAt    - job start timestamp (ms); skip emails older than this
   * @param {Set}       skipKeys     - row keys known to pre-date the job; always skipped
   */
  function findExchangeEmailRow(senderHints, subjectHints, startedAt = 0, skipKeys = new Set()) {
    const rows = Array.from(
      document.querySelectorAll('tr.zA, tr.zE, tr[jsmodel], div[role="row"]')
    );

    for (const row of rows) {
      // ── Skip rows that were already in the inbox before the job started ────
      if (skipKeys.has(rowKey(row))) continue;

      // ── Skip by timestamp if we can parse it ──────────────────────────────
      if (startedAt > 0) {
        const ts = parseRowTimestamp(row);
        // If timestamp is parseable and clearly before job start, skip
        if (ts !== null && ts < startedAt) continue;
      }

      // Sender: look for [email] attribute or .yX / .zF span
      const senderEl = row.querySelector('[email], .yX, .zF, [data-hovercard-id]');
      const senderAddr = (
        senderEl?.getAttribute('email') ||
        senderEl?.getAttribute('data-hovercard-id') ||
        senderEl?.textContent ||
        ''
      ).toLowerCase();

      // Subject: .y6 span is the subject in the list view
      const subjectEl = row.querySelector('.y6 span, .bog span, .bqe');
      const subjectText = (subjectEl?.textContent || row.textContent || '').toLowerCase();

      const fromExchange = senderHints.some((h) => senderAddr.includes(h));
      const isReport     = subjectHints.some((h) => subjectText.includes(h));

      if (fromExchange && isReport) return row;
    }

    return null;
  }

  // ── Email extraction ──────────────────────────────────────────────────────

  /**
   * Wait until at least one Gmail attachment download anchor appears in the DOM.
   * Gmail renders these after the email body — they may take 1–3 s.
   */
  function waitForAttachmentLinks(timeout = 6000) {
    return new Promise((resolve, reject) => {
      const GMAIL_ATTACH_SEL =
        'a[href*="attid="], a[href*="disp=attd"], a[href*="view=att"], a[href*="/d/"][href*="mail.google"]';

      if (document.querySelector(GMAIL_ATTACH_SEL)) return resolve();

      const observer = new MutationObserver(() => {
        if (document.querySelector(GMAIL_ATTACH_SEL)) {
          observer.disconnect();
          clearTimeout(timer);
          resolve();
        }
      });
      observer.observe(document.documentElement, { childList: true, subtree: true });

      const timer = setTimeout(() => {
        observer.disconnect();
        reject(new Error('No attachment links found'));
      }, timeout);
    });
  }

  async function openAndExtract(row, overlay, exchangeName) {
    overlay.update({ step: 3, status: `Found the ${exchangeName} email! Opening it...` });
    row.click();

    // Wait for the email body container to appear
    await waitForElement(
      '.ii.gt, .a3s.aiL, [data-message-id] .ii, .nH .ii',
      15000
    ).catch(() => null);

    // Wait for Gmail to render attachment download anchors
    overlay.update({ step: 3, status: 'Waiting for attachments to load...' });
    await waitForAttachmentLinks(6000).catch(() => null);
    await delay(1500); // extra buffer for late-rendering chips

    overlay.update({ step: 3, status: 'Searching for CSV attachment... (strategy 1/3)' });
    let result = await extractByGmailAttachLinks();

    if (!result) {
      overlay.update({ step: 3, status: 'Searching for CSV attachment... (strategy 2/3)' });
      result = await extractByAttachmentChips();
    }

    if (!result) {
      overlay.update({ step: 3, status: 'Searching for CSV attachment... (strategy 3/3)' });
      result = await extractFromEmailBody();
    }

    if (!result) {
      throw new Error(
        'Found the email but could not locate the CSV attachment. ' +
        'The email may still be loading — please try closing and reopening Gmail, ' +
        'or download the CSV manually and upload it on KoinX.'
      );
    }

    return result;
  }

  /**
   * Strategy 1 — Scan the page for real Gmail attachment download URLs.
   *
   * Gmail attachment download anchors use well-known URL patterns:
   *   • ?attid=...&disp=attd       (classic Gmail)
   *   • ?view=att&...              (another variant)
   *   • /mail/u/N/d/ATTACHMENT_ID  (newer Gmail)
   *
   * These are real HTTPS URLs that can be fetched with credentials.
   * We prefer any that mention ".csv" in the title/aria-label or filename.
   */
  async function extractByGmailAttachLinks() {
    const allLinks = Array.from(document.querySelectorAll('a[href]'));

    const attachLinks = allLinks.filter((a) => {
      const h = a.href || '';
      return (
        h.includes('attid=') ||
        h.includes('disp=attd') ||
        h.includes('view=att') ||
        (h.includes('/d/') && h.includes('mail.google'))
      );
    });

    if (attachLinks.length === 0) return null;

    // Prefer links that explicitly reference a CSV file
    const csvFirst = [
      ...attachLinks.filter((a) => {
        const label = (
          a.title + ' ' + (a.getAttribute('aria-label') || '') + ' ' + a.href
        ).toLowerCase();
        return label.includes('.csv') || label.includes('report');
      }),
      ...attachLinks,
    ];

    for (const link of csvFirst) {
      try {
        const { data, fileName } = await fetchToBase64(link.href, link);
        // Accept only text-based or CSV blobs (reject HTML login pages, etc.)
        if (isReportFile(data, fileName)) return { data, fileName };
      } catch {
        // Try next
      }
    }

    return null;
  }

  /**
   * Strategy 2 — Gmail attachment chip elements.
   *
   * Gmail renders attachment chips at the bottom of an open email.
   * Each chip has an anchor wrapping it OR child anchors for download/view.
   * We look for chips whose text mentions ".csv" / "report" / "trade".
   */
  async function extractByAttachmentChips() {
    const chips = Array.from(document.querySelectorAll(
      '.aQH, .aZo, .brc, [data-attachment-index], ' +
      '[jscontroller][data-tooltip], [aria-label*="Download" i]'
    ));

    for (const chip of chips) {
      const chipText = (chip.textContent + ' ' + (chip.getAttribute('aria-label') || '')).toLowerCase();
      if (!chipText.includes('.csv') && !chipText.includes('report') && !chipText.includes('trade')) continue;

      // Find any real href inside the chip
      const anchors = [
        chip.tagName === 'A' ? chip : null,
        chip.querySelector('a[href]'),
        chip.closest('a[href]'),
      ].filter(Boolean);

      for (const anchor of anchors) {
        const href = anchor.href;
        if (!href || href === window.location.href || href.startsWith('javascript')) continue;
        try {
          const { data, fileName } = await fetchToBase64(href, anchor);
          if (isReportFile(data, fileName)) return { data, fileName };
        } catch {
          // Try next anchor
        }
      }
    }

    return null;
  }

  /**
   * Strategy 3 — Email body links.
   *
   * BitBNS sends the report as an S3 link in the email body with link text "here".
   * Match by file extension in the URL path (.csv, .xlsx, .xls, .zip) rather than
   * link text, since exchanges use arbitrary anchor text ("here", "click", etc.).
   * Also unwrap Google's safe-redirect wrapper (www.google.com/url?q=...) if present.
   */
  async function extractFromEmailBody() {
    const bodyLinks = Array.from(document.querySelectorAll(
      '.ii.gt a, .a3s a, .nH a, [data-message-id] a'
    ));

    // Known report file extensions
    const REPORT_EXTS = ['.csv', '.xlsx', '.xls', '.zip'];

    for (const link of bodyLinks) {
      const href = resolveGmailHref(link);
      if (!href || href.startsWith('javascript')) continue;

      const text   = (link.textContent + ' ' + (link.title || '')).toLowerCase();
      const urlPath = href.split('?')[0].toLowerCase();

      const isFileByExt  = REPORT_EXTS.some((ext) => urlPath.endsWith(ext));
      const isFileByText = text.includes('download') || text.includes('report');

      if (isFileByExt || isFileByText) {
        try {
          const { data, fileName } = await fetchToBase64(href, link);
          if (isReportFile(data, fileName)) return { data, fileName };
        } catch {
          // Try next
        }
      }
    }

    return null;
  }

  /**
   * Gmail rewrites external links to go through www.google.com/url?q=<original>.
   * Unwrap that redirect so we fetch the real file URL directly.
   */
  function resolveGmailHref(link) {
    // getAttribute gives the raw attribute value before browser absolutises it
    let raw = link.getAttribute('href') || '';

    // Google safe redirect: https://www.google.com/url?q=ENCODED_ORIGINAL&...
    if (raw.includes('google.com/url') || raw.includes('google.com/url?')) {
      const m = raw.match(/[?&]q=([^&]+)/);
      if (m) return decodeURIComponent(m[1]);
    }

    // Fallback: use the browser-resolved absolute href
    return link.href || raw;
  }

  /**
   * Accepts the file types exchanges actually send: CSV, Excel (.xlsx/.xls), ZIP.
   * Rejects HTML pages (e.g. Google login redirects).
   */
  function isReportFile(dataUrl, fileName) {
    const mime = dataUrl.split(';')[0].replace('data:', '').toLowerCase();
    const name = (fileName || '').toLowerCase();

    // Hard reject — login redirect pages return text/html
    if (mime === 'text/html') return false;

    // Accept by MIME type
    if (mime === 'text/csv')                    return true;
    if (mime === 'text/plain')                  return true;
    if (mime === 'application/octet-stream')    return true;
    if (mime === 'application/vnd.ms-excel')    return true;  // .xls
    if (mime.includes('spreadsheetml'))         return true;  // .xlsx (OOXML)
    if (mime === 'application/zip')             return true;
    if (mime === 'application/x-zip-compressed') return true;

    // Accept by file extension when MIME is generic
    if (name.endsWith('.csv'))  return true;
    if (name.endsWith('.xlsx')) return true;
    if (name.endsWith('.xls'))  return true;
    if (name.endsWith('.zip'))  return true;

    return false;
  }

  /**
   * Fetch a URL and convert the response to a base64 data URL.
   *
   * credentials policy:
   *   'include' — Gmail attachment endpoints (mail.google.com, googleusercontent.com)
   *               require Google auth cookies.
   *   'omit'    — External URLs like S3 return `Access-Control-Allow-Origin: *`
   *               which the browser rejects when credentials are included.
   */
  async function fetchToBase64(url, sourceEl) {
    const isGmailEndpoint =
      url.includes('mail.google.com') || url.includes('googleusercontent.com');

    const response = await fetch(url, {
      credentials: isGmailEndpoint ? 'include' : 'omit',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${url}`);

    const blob = await response.blob();

    const fileName = deriveFileName(sourceEl, url);

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload  = () => resolve({ data: reader.result, fileName });
      reader.onerror = () => reject(new Error('FileReader error'));
      reader.readAsDataURL(blob);
    });
  }

  function deriveFileName(el, url) {
    // 1. title / aria-label on the element
    const attr = el?.getAttribute('title') || el?.getAttribute('aria-label') || '';
    if (attr.toLowerCase().includes('.csv')) return attr.trim();

    // 2. filename= in the URL
    const match = url.match(/filename[=*]["']?([^&"'\s]+)/i);
    if (match) return decodeURIComponent(match[1]);

    // 3. Last path segment
    const segment = url.split('/').pop().split('?')[0];
    if (segment && segment !== '') return segment;

    return 'trade_report.csv';
  }

  // ── Polling loop ──────────────────────────────────────────────────────────

  async function main() {
    const state = await getState();
    if (state.step !== 3) return;

    // Read exchange-specific hints from state (set by the exchange's bitbns.js init)
    // Fallback arrays prevent a crash if state was written by an older version.
    const senderHints  = state.emailSenderHints  || [];
    const subjectHints = state.emailSubjectHints || [];
    const koinxUrl     = state.koinxWalletUrl    || 'https://app.koinx.com';
    const exchangeName = state.exchangeName      || 'exchange';
    const startedAt    = state.startedAt         || 0;

    // ── Snapshot ALL pre-existing matching rows ──────────────────────────────
    // Wait for Gmail to render the inbox before snapshotting, then record
    // every matching row that already exists — these belong to previous jobs.
    await waitForElement('tr.zA, tr.zE, tr[jsmodel]', 5000).catch(() => null);

    const preExistingKeys = new Set();
    // Repeatedly call findExchangeEmailRow (which skips already-recorded keys)
    // until no more pre-existing matches are found — captures ALL old rows.
    let snap;
    while ((snap = findExchangeEmailRow(senderHints, subjectHints, 0, preExistingKeys)) !== null) {
      preExistingKeys.add(rowKey(snap));
    }

    const overlay = new window.KoinXOverlay();
    overlay.mount();
    overlay.update({ step: 3, status: 'Waiting for trade report email...' });

    let pollCount   = 0;
    let intervalId  = null;
    let processing  = false; // Prevent overlapping poll executions

    async function poll() {
      if (processing) return;
      pollCount++;

      if (pollCount > MAX_POLLS) {
        clearInterval(intervalId);
        overlay.update({
          step: 3,
          status: 'Email not received after 8 minutes.',
          done: false,
          error: 'Please check your Gmail manually for the trade report email.',
        });
        return;
      }

      // Skip rows that pre-existed + skip rows older than job start timestamp
      const row = findExchangeEmailRow(senderHints, subjectHints, startedAt, preExistingKeys);
      if (!row) return; // New email not arrived yet — wait for next poll

      // Found! Stop polling and extract.
      processing = true;
      clearInterval(intervalId);

      try {
        const { data, fileName } = await openAndExtract(row, overlay, exchangeName);

        // Persist CSV and advance step — clear reportData ONLY after KoinX upload
        await setState({ step: 4, reportData: data, reportFileName: fileName });

        overlay.update({
          step: 3,
          status: 'Report downloaded! Opening KoinX...',
          done: true,
          error: null,
        });

        await delay(1200);
        window.open(koinxUrl, '_blank');
      } catch (err) {
        overlay.update({
          step: 3,
          status: 'Could not extract the report.',
          done: false,
          error: err.message,
        });
      }
    }

    // Run once immediately (in case the email is already in the inbox)
    await poll();

    if (!processing) {
      intervalId = setInterval(poll, 5000);

      window.addEventListener('beforeunload', () => {
        if (intervalId) clearInterval(intervalId);
      }, { once: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main, { once: true });
  } else {
    main();
  }
})();
