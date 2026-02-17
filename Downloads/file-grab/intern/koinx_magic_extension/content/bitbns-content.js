/**
 * content/bitbns-content.js
 *
 * Handles two steps on bitbns.com:
 *   Step 1 (state.step === 1) — Poll for login every 5 s. Once logged in,
 *                               navigate to the trade-report page.
 *   Step 2 (state.step === 2) — Fill the date range, ensure "Trade Report"
 *                               is selected, click "Mail Report".
 *
 * Injected by background.js; overlay.js is injected first so
 * window.KoinXOverlay is available when this script runs.
 */

(function () {
  // ── Injection guard ───────────────────────────────────────────────────────
  // If the same page fires onUpdated twice (e.g. hash change), we must not
  // run the logic a second time.
  if (window.__koinxBitbnsInjected) return;
  window.__koinxBitbnsInjected = true;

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

  // ── DOM utilities ─────────────────────────────────────────────────────────

  /**
   * Wait for a CSS selector to appear using MutationObserver.
   * No hardcoded sleeps — resolves as soon as the element exists.
   */
  function waitForElement(selector, timeout = 15000) {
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
        reject(new Error(`waitForElement timed out: ${selector}`));
      }, timeout);
    });
  }

  /**
   * Find an element among given tag names whose text content matches `text`
   * (exact first, then partial fallback).
   */
  function findByText(tags, text) {
    const lower = text.toLowerCase().trim();
    for (const tag of tags) {
      const els = Array.from(document.querySelectorAll(tag));
      // Exact match
      const exact = els.find((el) => el.textContent.trim().toLowerCase() === lower);
      if (exact) return exact;
    }
    for (const tag of tags) {
      const els = Array.from(document.querySelectorAll(tag));
      // Partial match
      const partial = els.find((el) => el.textContent.trim().toLowerCase().includes(lower));
      if (partial) return partial;
    }
    return null;
  }

  /**
   * Set a value on a native or React/framework-controlled input and fire
   * the events frameworks need to pick up the change.
   */
  function setInputValue(input, value) {
    // Works for both plain inputs and React-controlled inputs
    const nativeSetter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value'
    )?.set;
    if (nativeSetter) {
      nativeSetter.call(input, value);
    } else {
      input.value = value;
    }
    input.dispatchEvent(new Event('input',  { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  /**
   * Find a date input near a label containing one of the given keywords.
   */
  function findDateInputNear(...keywords) {
    const inputs = Array.from(document.querySelectorAll('input'));
    for (const input of inputs) {
      const label = document.querySelector(`label[for="${input.id}"]`)
                 || input.closest('label');
      const text = (
        (label ? label.textContent : '') +
        (input.placeholder || '') +
        (input.name || '') +
        (input.getAttribute('aria-label') || '')
      ).toLowerCase();
      if (keywords.some((k) => text.includes(k.toLowerCase()))) return input;
    }
    return null;
  }

  function delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ── Login detection ───────────────────────────────────────────────────────

  /**
   * Returns true if the page shows signs of a logged-in user.
   * Selector list covers several BitBNS UI versions.
   */
  function isLoggedIn() {
    const selectors = [
      '[data-testid="user-avatar"]',
      '.user-profile',
      '.user-avatar',
      '.header-user-info',
      '[aria-label="My Account"]',
      '[aria-label="Profile"]',
      '.account-menu',
      // BitBNS shows a "Portfolio" or "Wallet" link only when logged in
      'a[href*="portfolio"]',
      'a[href*="wallet"]',
      // Generic: a Logout button always means logged in
      'button[aria-label*="logout" i]',
      'a[href*="logout"]',
    ];
    return selectors.some((s) => document.querySelector(s) !== null);
  }

  // ── Step 1: Login check ───────────────────────────────────────────────────

  async function runLoginCheck(overlay) {
    overlay.update({ step: 1, status: 'Checking BitBNS login status...' });

    if (isLoggedIn()) {
      await onLoggedIn(overlay);
      return;
    }

    overlay.update({
      step: 1,
      status: 'Not logged in. Please log in to BitBNS to continue.',
      done: false,
      error: null,
    });

    let intervalId = null;

    intervalId = setInterval(async () => {
      if (isLoggedIn()) {
        clearInterval(intervalId);
        intervalId = null;
        await onLoggedIn(overlay);
      }
    }, 5000);

    // Clean up if the user navigates away manually
    window.addEventListener('beforeunload', () => {
      if (intervalId) clearInterval(intervalId);
    }, { once: true });
  }

  async function onLoggedIn(overlay) {
    overlay.update({ step: 1, status: 'Logged in! Navigating to Trade Report page...' });
    await setState({ step: 2 });

    // Navigate — may be a hash change (SPA) or a full redirect
    window.location.href = 'https://bitbns.com/trade/#/profile/trade-report';

    // If this is a hash-only navigation, the script survives the URL change.
    // Wait for the DOM to settle, then handle step 2 from here.
    // (If it's a full page reload, background.js re-injects for step 2.)
    await delay(1500);

    const freshState = await getState();
    if (freshState.step === 2) {
      await runTradeReportForm(overlay, freshState);
    }
  }

  // ── Step 2: Fill and submit trade report form ─────────────────────────────

  async function runTradeReportForm(overlay, state) {
    overlay.update({ step: 2, status: 'Loading Trade Report page...' });

    // Wait for the page to render meaningful content
    // Try known selectors; if none appears within 20 s, proceed anyway
    await Promise.race([
      waitForElement('[class*="trade-report"]', 20000),
      waitForElement('[id*="trade-report"]',   20000),
      waitForElement('input[type="date"]',      20000),
      delay(20000), // absolute fallback
    ]).catch(() => null);

    try {
      await fillAndSubmitForm(overlay, state);
    } catch (err) {
      overlay.update({
        step: 2,
        status: 'Could not complete the form automatically.',
        done: false,
        error: err.message,
      });
    }
  }

  async function fillAndSubmitForm(overlay, state) {
    // 1. Make sure "Trade Report" tab/section is active
    const tradeReportTab = findByText(['a', 'button', 'li', 'span', 'div[role="tab"]'], 'Trade Report');
    if (tradeReportTab) {
      tradeReportTab.click();
      await delay(600);
    }

    overlay.update({ step: 2, status: 'Filling date range...' });

    // 2. Find date inputs — try type="date" first, then labeled text inputs
    let fromInput = null;
    let toInput   = null;

    const dateInputs = Array.from(document.querySelectorAll('input[type="date"]'));
    if (dateInputs.length >= 2) {
      [fromInput, toInput] = dateInputs;
    } else {
      fromInput = findDateInputNear('from', 'start', 'begin');
      toInput   = findDateInputNear('to',   'end',   'till', 'until');
    }

    if (fromInput) setInputValue(fromInput, state.fromDate);
    if (toInput)   setInputValue(toInput,   state.toDate);

    if (!fromInput && !toInput) {
      throw new Error(
        'Could not find date inputs on this page. ' +
        'BitBNS may have updated their UI. Please fill dates manually and click "Mail Report".'
      );
    }

    await delay(500);

    // 3. Click "Mail Report"
    const mailBtn = findByText(['button', 'a', 'div[role="button"]'], 'Mail Report')
                 || findByText(['button', 'a'], 'Email Report')
                 || findByText(['button', 'a'], 'Send Report');

    if (!mailBtn) {
      throw new Error(
        'Could not find the "Mail Report" button. ' +
        'Please click it manually once the dates are filled.'
      );
    }

    overlay.update({ step: 2, status: 'Clicking "Mail Report"...' });
    mailBtn.click();

    // 4. Advance state and open Gmail
    await delay(1500);
    await setState({ step: 3 });

    overlay.update({
      step: 2,
      status: 'Report requested! Opening Gmail to wait for the email...',
      done: true,
      error: null,
    });

    await delay(1200);
    window.open('https://mail.google.com', '_blank');
  }

  // ── Entry point ───────────────────────────────────────────────────────────

  async function main() {
    const state = await getState();

    if (state.step !== 1 && state.step !== 2) return; // Nothing to do here

    const overlay = new window.KoinXOverlay();
    overlay.mount();

    if (state.step === 1) {
      await runLoginCheck(overlay);
    } else {
      // state.step === 2 — injected fresh on the trade-report page
      await runTradeReportForm(overlay, state);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main, { once: true });
  } else {
    main();
  }
})();
