/**
 * exchanges/bitbns/bitbns.js
 *
 * Step 1 — Popup UI controller for the BitBNS exchange screen.
 *
 * Responsibilities:
 *   • Show the date-range form when no job is running.
 *   • Validate inputs, save state, and open BitBNS in a new tab.
 *   • Show a live step-progress list when a job is already in progress.
 *   • Allow the user to cancel and reset.
 *
 * Called by popup.js: init(container)
 */

// ── Step definitions ──────────────────────────────────────────────────────

const STEPS = [
  { label: 'Select date range',          completedAtStep: 1 },
  { label: 'Log in to BitBNS',           completedAtStep: 2 },
  { label: 'Request trade report email', completedAtStep: 3 },
  { label: 'Download from Gmail',        completedAtStep: 4 },
  { label: 'Upload to KoinX',            completedAtStep: 5 },
];

const STEP_HINTS = {
  1: 'Open BitBNS in the new tab and log in if prompted.',
  2: 'Navigate to the Trade Report page. The extension will fill the dates.',
  3: 'Check Gmail — the extension is waiting for the BitBNS email.',
  4: 'The extension is uploading your report to KoinX.',
  5: 'All done! Your report has been imported into KoinX.',
};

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

// ── Fiscal year helpers ───────────────────────────────────────────────────

/**
 * Returns the start and end of the current Indian fiscal year (Apr–Mar)
 * as ISO date strings, computed dynamically — never hardcoded.
 */
function currentFiscalYear() {
  const today = new Date();
  const year  = today.getFullYear();
  const month = today.getMonth(); // 0-indexed; April = 3

  const fyStartYear = month >= 3 ? year : year - 1;
  const fyEndYear   = fyStartYear + 1;

  return {
    from: `${fyStartYear}-04-01`,
    to:   `${fyEndYear}-03-31`,
  };
}

// ── Step list rendering ───────────────────────────────────────────────────

function renderSteps(listEl, currentStep) {
  listEl.innerHTML = '';

  STEPS.forEach(({ label, completedAtStep }, index) => {
    const li = document.createElement('li');
    li.classList.add('step-item');

    if (currentStep >= completedAtStep) {
      li.classList.add('done');
    } else if (currentStep === completedAtStep - 1) {
      li.classList.add('active');
    } else {
      li.classList.add('pending');
    }

    const badge = document.createElement('span');
    badge.classList.add('step-badge');
    badge.textContent = String(index + 1);

    const text = document.createElement('span');
    text.classList.add('step-label-text');
    text.textContent = label;

    const check = document.createElement('span');
    check.classList.add('step-check');
    check.setAttribute('aria-hidden', 'true');
    check.textContent = '✓';

    li.appendChild(badge);
    li.appendChild(text);
    li.appendChild(check);
    listEl.appendChild(li);
  });
}

// ── Form helpers ──────────────────────────────────────────────────────────

function showError(el, msg) {
  el.textContent = msg;
  el.classList.remove('hidden');
}

function clearError(el) {
  el.textContent = '';
  el.classList.add('hidden');
}

// ── Main init ─────────────────────────────────────────────────────────────

export async function init(container) {
  const state = await getState();

  // All DOM queries scoped to container — never document.querySelector globally
  const viewForm     = container.querySelector('#view-form');
  const viewProgress = container.querySelector('#view-progress');
  const form         = container.querySelector('#report-form');
  const fromInput    = container.querySelector('#from-date');
  const toInput      = container.querySelector('#to-date');
  const formError    = container.querySelector('#form-error');
  const stepList     = container.querySelector('#step-list');
  const progressHint = container.querySelector('#progress-hint');
  const btnReset     = container.querySelector('#btn-reset');
  const submitBtn    = container.querySelector('#btn-submit');

  // Default dates: current fiscal year
  const { from, to } = currentFiscalYear();
  fromInput.value = from;
  toInput.value   = to;

  // Prevent future "to" dates
  const todayIso = new Date().toISOString().slice(0, 10);
  fromInput.max  = todayIso;
  toInput.max    = todayIso;

  // ── Decide which view to show ──────────────────────────────────────────

  if (state.step > 0 && state.step < 5) {
    // Job in progress
    viewForm.classList.add('hidden');
    viewProgress.classList.remove('hidden');
    renderSteps(stepList, state.step);
    progressHint.textContent = STEP_HINTS[state.step] || '';
  } else if (state.step === 5) {
    // Completed — clear state so a fresh run can start
    await chrome.storage.local.remove('koinxJob');
  }

  // ── Form submission ────────────────────────────────────────────────────

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearError(formError);

    const fromDate = fromInput.value;
    const toDate   = toInput.value;

    if (!fromDate || !toDate) {
      showError(formError, 'Please select both a from date and a to date.');
      return;
    }
    if (new Date(fromDate) >= new Date(toDate)) {
      showError(formError, '"From" date must be before "To" date.');
      return;
    }
    if (new Date(toDate) > new Date()) {
      showError(formError, '"To" date cannot be in the future.');
      return;
    }

    submitBtn.disabled    = true;
    submitBtn.textContent = 'Opening BitBNS…';

    // Store exchange-specific metadata so content scripts and background.js
    // can remain fully exchange-agnostic (no hardcoding in those files).
    await setState({
      step:              1,
      fromDate,
      toDate,
      startedAt:         Date.now(),
      // Human-readable name used in the popup banner (exchange-agnostic banner reads this)
      exchangeName:      'BitBNS',
      // Fields read by background.js to decide which content script to inject
      websiteDomain:     'bitbns.com',
      contentScript:     'content/bitbns-content.js',
      // Fields read by gmail-content.js to find the report email
      emailSenderHints:  ['bitbns', 'bns.in'],
      emailSubjectHints: ['trade report', 'transaction report', 'export'],
      // Field read by koinx-content.js for the upload destination
      koinxWalletUrl:
        'https://app.koinx.com/add-wallet?wallet=637dfeca07c91a0013423fe1&method=csv',
    });

    viewForm.classList.add('hidden');
    viewProgress.classList.remove('hidden');
    renderSteps(stepList, 1);
    progressHint.textContent = STEP_HINTS[1];

    // background.js will inject bitbns-content.js automatically
    chrome.tabs.create({ url: 'https://bitbns.com' });
  });

  // ── Cancel / reset ─────────────────────────────────────────────────────

  btnReset.addEventListener('click', async () => {
    await chrome.storage.local.remove('koinxJob');

    const { from: f, to: t } = currentFiscalYear();
    fromInput.value = f;
    toInput.value   = t;
    clearError(formError);

    submitBtn.disabled    = false;
    submitBtn.textContent = 'Start Extraction';

    viewProgress.classList.add('hidden');
    viewForm.classList.remove('hidden');
  });

  // ── Live step updates while popup is open ──────────────────────────────
  // Keeps the step list in sync if a content script advances the job state
  // while the user has this popup screen open.

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.koinxJob) return;
    const newJob = changes.koinxJob.newValue;
    if (!newJob) return;

    if (!viewProgress.classList.contains('hidden')) {
      renderSteps(stepList, newJob.step);
      progressHint.textContent = STEP_HINTS[newJob.step] || '';
    }
  });
}
