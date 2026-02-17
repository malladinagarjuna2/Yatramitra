/**
 * background.js — Service Worker (Manifest V3)
 *
 * Watches tab URL changes and injects content scripts when the user
 * navigates to a relevant site while a KoinX job is in progress.
 *
 * ── Adding a new exchange ──────────────────────────────────────────────────
 * This file requires NO changes when adding a new exchange.
 * All exchange-specific routing is driven by the data stored in koinxJob:
 *   koinxJob.websiteDomain   — domain to watch for steps 1 & 2
 *   koinxJob.contentScript   — exchange's content script to inject
 *
 * Only exchanges/registry.js needs to be updated.
 * ──────────────────────────────────────────────────────────────────────────
 */

// Gmail and KoinX rules are fixed (shared across all exchanges)
const FIXED_RULES = [
  {
    match:   (url) => url.includes('mail.google.com'),
    steps:   [3],
    scripts: ['content/overlay.js', 'content/gmail-content.js'],
  },
  {
    match:   (url) => url.includes('app.koinx.com'),
    steps:   [4],
    scripts: ['content/overlay.js', 'content/koinx-content.js'],
  },
];

async function getJob() {
  const result = await chrome.storage.local.get('koinxJob');
  return result?.koinxJob || { step: 0 };
}

async function checkAndInject(tabId, url) {
  if (!url) return;
  if (url.startsWith('chrome://') || url.startsWith('chrome-extension://')) return;

  const job = await getJob();

  // 0 = idle, 5 = complete — nothing to do
  if (job.step === 0 || job.step === 5) return;

  // ── Check fixed rules (Gmail, KoinX) ────────────────────────────────────
  for (const rule of FIXED_RULES) {
    if (rule.match(url) && rule.steps.includes(job.step)) {
      await inject(tabId, rule.scripts);
      return;
    }
  }

  // ── Check the active exchange's website (steps 1 & 2) ───────────────────
  // websiteDomain and contentScript come from the job state, which was
  // populated from registry.js when the job started.
  if (
    job.websiteDomain &&
    job.contentScript &&
    url.includes(job.websiteDomain) &&
    [1, 2].includes(job.step)
  ) {
    await inject(tabId, ['content/overlay.js', job.contentScript]);
  }
}

async function inject(tabId, files) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files });
  } catch (err) {
    // Tab may have navigated away or be a restricted page — this is expected
    console.warn('[KoinX BG] Injection skipped for tab', tabId, '—', err.message);
  }
}

// Full page loads
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'complete' && tab.url) {
    checkAndInject(tabId, tab.url);
  }

  // SPA hash/history navigations (no full reload — tab.url may not update)
  if (changeInfo.url) {
    checkAndInject(tabId, changeInfo.url);
  }
});
