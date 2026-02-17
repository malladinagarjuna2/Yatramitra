import EXCHANGE_REGISTRY from '../exchanges/registry.js';

/**
 * Popup Controller
 *
 * Manages screen navigation and the exchange list.
 * Each exchange registers itself via the registry — this file
 * never contains exchange-specific logic.
 */
const PopupController = (() => {
  /* ---------- DOM refs ---------- */
  const screenMain = document.getElementById('screen-main');
  const screenExchange = document.getElementById('screen-exchange');
  const exchangeContent = document.getElementById('exchange-screen-content');
  const exchangeListEl = document.getElementById('exchange-list');
  const noResultsEl = document.getElementById('no-results');
  const searchInput = document.getElementById('search-input');

  /* ---------- State ---------- */
  let currentExchange = null;

  /* ---------- Helpers ---------- */

  /**
   * Generate initials from an exchange name for the icon placeholder.
   */
  function getInitials(name) {
    return name
      .split(/\s+/)
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  }

  /**
   * Create a single exchange card element.
   */
  function createExchangeCard(exchange) {
    const card = document.createElement('div');
    card.classList.add('exchange-card');
    card.dataset.exchangeId = exchange.id;

    card.innerHTML = `
      <div class="exchange-icon">${getInitials(exchange.name)}</div>
      <div class="exchange-info">
        <div class="exchange-name">${exchange.name}</div>
        <div class="exchange-desc">${exchange.description}</div>
      </div>
      <svg class="exchange-arrow" width="20" height="20" viewBox="0 0 24 24"
           fill="none" stroke="currentColor" stroke-width="2">
        <polyline points="9 18 15 12 9 6" />
      </svg>
    `;

    card.addEventListener('click', () => openExchange(exchange));
    return card;
  }

  /* ---------- Rendering ---------- */

  /**
   * Render the exchange list, optionally filtered by a query string.
   */
  function renderExchangeList(query = '') {
    exchangeListEl.innerHTML = '';

    const filtered = EXCHANGE_REGISTRY.filter((ex) =>
      ex.name.toLowerCase().includes(query.toLowerCase()),
    );

    if (filtered.length === 0) {
      noResultsEl.classList.remove('hidden');
    } else {
      noResultsEl.classList.add('hidden');
      filtered.forEach((ex) => {
        exchangeListEl.appendChild(createExchangeCard(ex));
      });
    }
  }

  /* ---------- Navigation ---------- */

  /**
   * Switch visible screen.
   */
  function showScreen(screen) {
    screenMain.classList.remove('active');
    screenExchange.classList.remove('active');
    screen.classList.add('active');
  }

  /**
   * Load an exchange's screen into the exchange container.
   */
  async function openExchange(exchange) {
    currentExchange = exchange;

    try {
      const htmlPath = chrome.runtime.getURL(`${exchange.folder}/${exchange.entryHtml}`);
      const response = await fetch(htmlPath);
      if (!response.ok) throw new Error(`Failed to load ${exchange.name} screen`);

      const html = await response.text();
      exchangeContent.innerHTML = html;

      // Load exchange-specific CSS
      loadExchangeCss(exchange);

      // Load exchange-specific JS
      await loadExchangeJs(exchange);

      // Wire up the back button (convention: every exchange screen has .btn-back)
      const backBtn = exchangeContent.querySelector('.btn-back');
      if (backBtn) {
        backBtn.addEventListener('click', goBack);
      }

      showScreen(screenExchange);
    } catch (err) {
      console.error(`[Popup] Error loading exchange "${exchange.id}":`, err);
      exchangeContent.innerHTML = `
        <div class="exchange-screen-header">
          <button class="btn-back" id="err-back">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
              <polyline points="15 18 9 12 15 6" />
            </svg>
          </button>
          <span class="exchange-screen-title">Error</span>
        </div>
        <div class="exchange-screen-body" style="color:var(--color-text-muted);text-align:center;padding-top:40px;">
          Could not load the ${exchange.name} screen.<br/>Please try again.
        </div>
      `;
      document.getElementById('err-back').addEventListener('click', goBack);
      showScreen(screenExchange);
    }
  }

  /**
   * Load exchange-specific CSS dynamically (idempotent).
   */
  function loadExchangeCss(exchange) {
    const linkId = `css-${exchange.id}`;
    if (document.getElementById(linkId)) return;

    const link = document.createElement('link');
    link.id = linkId;
    link.rel = 'stylesheet';
    link.href = chrome.runtime.getURL(`${exchange.folder}/${exchange.entryCss}`);
    document.head.appendChild(link);
  }

  /**
   * Load exchange-specific JS as an ES module.
   */
  async function loadExchangeJs(exchange) {
    try {
      const module = await import(
        chrome.runtime.getURL(`${exchange.folder}/${exchange.entryJs}`)
      );
      if (typeof module.init === 'function') {
        module.init(exchangeContent);
      }
    } catch (err) {
      console.warn(`[Popup] Could not load JS for "${exchange.id}":`, err);
    }
  }

  /**
   * Return to the main exchange list.
   */
  function goBack() {
    currentExchange = null;
    exchangeContent.innerHTML = '';
    showScreen(screenMain);
  }

  /* ---------- Event Binding ---------- */

  function bindEvents() {
    searchInput.addEventListener('input', (e) => {
      renderExchangeList(e.target.value.trim());
    });
  }

  /* ---------- Active job banner ---------- */

  // Banner text is built from state — no exchange names hardcoded here.
  // Each exchange stores its own name in state.exchangeName when starting a job.
  const STEP_BANNER_SUFFIX = {
    1: 'login',
    2: 'trade report page',
    3: 'Gmail — waiting for email',
    4: 'KoinX — uploading report',
  };

  async function updateJobBanner() {
    const banner     = document.getElementById('job-banner');
    const bannerText = document.getElementById('job-banner-text');
    if (!banner || !bannerText) return;

    const result = await chrome.storage.local.get('koinxJob');
    const job    = result?.koinxJob;

    if (job && job.step > 0 && job.step < 5) {
      const name   = job.exchangeName || 'Exchange';
      const suffix = STEP_BANNER_SUFFIX[job.step] || 'in progress';
      // e.g. "BitBNS — login" or "WazirX — trade report page"
      bannerText.textContent = `${name} — ${suffix}`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  /* ---------- Init ---------- */

  function init() {
    renderExchangeList();
    bindEvents();
    updateJobBanner();

    // Keep banner live if a content script advances the step
    // while the popup is open
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.koinxJob) {
        updateJobBanner();
      }
    });
  }

  return { init };
})();

document.addEventListener('DOMContentLoaded', PopupController.init);
