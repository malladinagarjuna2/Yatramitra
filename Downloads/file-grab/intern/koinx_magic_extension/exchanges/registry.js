/**
 * Exchange Registry
 *
 * Central configuration for ALL supported exchanges.
 *
 * ── To add a new exchange ──────────────────────────────────────────────────
 *   1. Create a folder:  exchanges/<id>/
 *   2. Add HTML, JS, CSS files inside that folder.
 *   3. Add one entry to EXCHANGE_REGISTRY below — that's it.
 *      background.js, gmail-content.js, koinx-content.js, and popup.js
 *      are all data-driven and require NO changes.
 * ──────────────────────────────────────────────────────────────────────────
 *
 * Entry fields:
 *   id              Unique slug used as the job identifier.
 *   name            Display name shown in the exchange list.
 *   description     Short subtitle shown in the card.
 *   folder          Path to the exchange's asset folder (relative to extension root).
 *   entryHtml       HTML fragment injected into the popup exchange screen.
 *   entryJs         ES module loaded by the popup; must export init(container).
 *   entryCss        CSS file loaded alongside the exchange screen.
 *   websiteUrl      URL opened when the user clicks "Start Extraction".
 *   websiteDomain   Domain substring used by background.js to detect the exchange tab.
 *   contentScript   Path to the content script that automates the exchange website.
 *   emailSenderHints  Substrings matched against the sender address in Gmail.
 *   emailSubjectHints Substrings matched against the email subject line in Gmail.
 *   koinxWalletUrl  KoinX import URL for this exchange's CSV format.
 */
const EXCHANGE_REGISTRY = [
  {
    id:          'bitbns',
    name:        'BitBNS',
    description: 'Indian crypto exchange',
    folder:      'exchanges/bitbns',
    entryHtml:   'bitbns.html',
    entryJs:     'bitbns.js',
    entryCss:    'bitbns.css',

    websiteUrl:    'https://bitbns.com',
    websiteDomain: 'bitbns.com',
    contentScript: 'content/bitbns-content.js',

    // Used by gmail-content.js to find the report email — no hardcoding elsewhere
    emailSenderHints:  ['bitbns', 'bns.in'],
    emailSubjectHints: ['trade report', 'transaction report', 'export'],

    // Used by koinx-content.js for the file upload destination
    koinxWalletUrl:
      'https://app.koinx.com/add-wallet?wallet=637dfeca07c91a0013423fe1?method=csv',
  },

  // ── Add new exchanges below ─────────────────────────────────────────────
  // Example (WazirX — not yet implemented):
  // {
  //   id:          'wazirx',
  //   name:        'WazirX',
  //   description: 'Indian crypto exchange',
  //   folder:      'exchanges/wazirx',
  //   entryHtml:   'wazirx.html',
  //   entryJs:     'wazirx.js',
  //   entryCss:    'wazirx.css',
  //   websiteUrl:    'https://wazirx.com',
  //   websiteDomain: 'wazirx.com',
  //   contentScript: 'content/wazirx-content.js',
  //   emailSenderHints:  ['wazirx', 'noreply@wazirx.com'],
  //   emailSubjectHints: ['trade history', 'transaction report'],
  //   koinxWalletUrl:    'https://app.koinx.com/add-wallet?wallet=<WALLET_ID>?method=csv',
  // },
];

export default EXCHANGE_REGISTRY;
