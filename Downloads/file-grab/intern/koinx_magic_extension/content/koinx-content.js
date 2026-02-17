/**
 * content/koinx-content.js
 *
 * Step 4 — Uploads the downloaded BitBNS CSV to KoinX.
 *
 * Flow:
 *   a) If the page is the login/get-started page, show "please log in" and
 *      poll every 5 s until the URL changes to the upload page.
 *   b) Once on the add-wallet page, wait for the file-input element, build
 *      a File object from the stored base64 data, and dispatch it.
 *   c) On success: wipe reportData from storage (sensitive data cleanup)
 *      and advance state to step 5 (done).
 *
 * Injected by background.js when the user is on app.koinx.com and
 * state.step === 4.  overlay.js is injected first.
 */

(function () {
  // ── Injection guard ───────────────────────────────────────────────────────
  if (window.__koinxKoinxInjected) return;
  window.__koinxKoinxInjected = true;

  // ── Constants ─────────────────────────────────────────────────────────────

  const UPLOAD_PATH = '/add-wallet';
  const LOGIN_PATHS = ['/get-started', '/login', '/signup', '/auth'];

  // koinxWalletUrl is read from job state at runtime (populated from registry.js).
  // Each exchange has its own KoinX wallet ID — keeping this generic means
  // koinx-content.js needs zero changes when a new exchange is added.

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
        reject(new Error(`Timeout waiting for: ${selector}`));
      }, timeout);
    });
  }

  // ── Page state detection ──────────────────────────────────────────────────

  function isOnLoginPage() {
    return LOGIN_PATHS.some((p) => window.location.pathname.startsWith(p));
  }

  function isOnUploadPage() {
    return window.location.pathname.startsWith(UPLOAD_PATH);
  }

  // ── File reconstruction ───────────────────────────────────────────────────

  /**
   * Convert a base64 data URL (produced by FileReader.readAsDataURL) back
   * into a File object so it can be dropped into an <input type="file">.
   */
  function dataUrlToFile(dataUrl, fileName) {
    const [header, base64] = dataUrl.split(',');
    const mimeMatch = header.match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : 'text/csv';

    const binary  = atob(base64);
    const bytes   = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    return new File([bytes], fileName, { type: mime });
  }

  // ── File upload ───────────────────────────────────────────────────────────

  /**
   * Programmatically assign a File to a file input and dispatch all the
   * events modern frameworks (React, etc.) need to notice the change.
   * Also fires a DragEvent on the nearest drop-zone element.
   */
  async function dropFileOnInput(fileInput, file) {
    const dt = new DataTransfer();
    dt.items.add(file);

    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    fileInput.dispatchEvent(new Event('input',  { bubbles: true }));

    // Some KoinX drop-zones listen for a real 'drop' event on a wrapper div
    const dropZone =
      fileInput.closest('[class*="drop" i]') ||
      fileInput.closest('[class*="upload" i]') ||
      fileInput.closest('[class*="drag" i]') ||
      fileInput.parentElement;

    if (dropZone && dropZone !== fileInput) {
      const dropEvt = new DragEvent('drop', {
        bubbles:    true,
        cancelable: true,
        dataTransfer: dt,
      });
      dropZone.dispatchEvent(dropEvt);
    }
  }

  // ── Step handlers ─────────────────────────────────────────────────────────

  async function handleLoginWait(overlay, koinxWalletUrl) {
    overlay.update({
      step: 4,
      status: 'Please log in to KoinX to continue.',
      done: false,
      error: null,
    });

    let intervalId = null;

    intervalId = setInterval(() => {
      if (!isOnLoginPage()) {
        clearInterval(intervalId);
        intervalId = null;
        // Redirect back to the upload page now that we're logged in
        window.location.href = koinxWalletUrl;
      }
    }, 5000);

    window.addEventListener('beforeunload', () => {
      if (intervalId) clearInterval(intervalId);
    }, { once: true });
  }

  async function handleUpload(overlay, state) {
    overlay.update({ step: 4, status: 'Looking for the file upload area...' });

    let fileInput;
    try {
      fileInput = await waitForElement('input[type="file"]', 15000);
    } catch {
      overlay.update({
        step: 4,
        status: 'Upload area not found.',
        done: false,
        error: 'Please refresh the KoinX page and try again.',
      });
      return;
    }

    const fileName = state.reportFileName || 'bitbns_trade_report.csv';
    const file     = dataUrlToFile(state.reportData, fileName);

    overlay.update({ step: 4, status: 'Uploading trade report to KoinX...' });

    await dropFileOnInput(fileInput, file);

    // Give the UI a moment to react before confirming
    await delay(2000);

    // ── Critical: wipe sensitive data from storage immediately ──────────────
    await setState({ step: 5, reportData: null, reportFileName: null });

    overlay.update({
      step: 4,
      status: 'Done! Your trade report has been uploaded to KoinX.',
      done: true,
      error: null,
    });
  }

  // ── Entry point ───────────────────────────────────────────────────────────

  async function main() {
    const state = await getState();
    if (state.step !== 4) return;

    if (!state.reportData) {
      // Storage was cleared or something went wrong — cannot proceed
      return;
    }

    // Read the wallet URL from state — set by registry.js, exchange-specific
    const koinxWalletUrl = state.koinxWalletUrl || 'https://app.koinx.com';

    const overlay = new window.KoinXOverlay();
    overlay.mount();

    if (isOnLoginPage()) {
      await handleLoginWait(overlay, koinxWalletUrl);
    } else if (isOnUploadPage()) {
      await handleUpload(overlay, state);
    } else {
      // Unknown KoinX page — redirect to the correct upload URL
      window.location.href = koinxWalletUrl;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', main, { once: true });
  } else {
    main();
  }
})();
