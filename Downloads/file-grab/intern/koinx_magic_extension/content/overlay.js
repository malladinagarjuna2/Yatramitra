/**
 * content/overlay.js
 *
 * Defines window.KoinXOverlay — a floating, draggable Shadow DOM panel
 * injected into exchange/Gmail/KoinX pages to show the job's current step.
 *
 * Must be injected BEFORE any step-specific content script.
 * Shadow DOM (mode: 'closed') isolates styles completely from the page.
 */

(function () {
  if (window.__koinxOverlayDefined) return;
  window.__koinxOverlayDefined = true;

  const STEP_LABELS = {
    1: 'Step 2 of 5 — BitBNS Login',
    2: 'Step 3 of 5 — Trade Report',
    3: 'Step 4 of 5 — Gmail',
    4: 'Step 5 of 5 — KoinX Upload',
    5: 'All Done!',
  };

  const PANEL_WIDTH = 300; // matches .panel { width } in CSS below

  class KoinXOverlay {
    constructor() {
      this._host      = null;
      this._shadow    = null;
      this._stepEl    = null;
      this._statusEl  = null;
      this._iconEl    = null;
      this._errorEl   = null;
      this._dismissed = false;

      // Drag state
      this._dragging    = false;
      this._dragOffsetX = 0;
      this._dragOffsetY = 0;

      // Bound handlers — stored so they can be removed on unmount
      this._onMouseMove = this._onMouseMove.bind(this);
      this._onMouseUp   = this._onMouseUp.bind(this);
    }

    mount() {
      if (this._host) return;

      // Host element — inline styles only, no class (avoids page CSS collisions)
      this._host = document.createElement('div');
      this._host.id = 'koinx-overlay-host';

      // Start at bottom-right; dragging will switch to top/left coordinates
      Object.assign(this._host.style, {
        position:  'fixed',
        bottom:    '24px',
        right:     '24px',
        zIndex:    '2147483647',
        // Prevent the host element itself from having any visual footprint
        // that could interfere — the panel inside the shadow handles all visuals
        lineHeight: '0',
      });

      // Closed shadow root — completely isolated from the page
      this._shadow = this._host.attachShadow({ mode: 'closed' });

      this._shadow.innerHTML = `
        <style>
          *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

          .panel {
            width: ${PANEL_WIDTH}px;
            background: #1a1d27;
            border: 1px solid #2a2e3a;
            border-radius: 12px;
            box-shadow: 0 8px 32px rgba(0, 0, 0, 0.55);
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
            overflow: hidden;
            user-select: none;
          }

          /* ── Header — drag handle ─────────────────────────────────── */
          .panel-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 10px 14px;
            background: #0f1117;
            border-bottom: 1px solid #2a2e3a;
            cursor: grab;
          }
          .panel-header.dragging { cursor: grabbing; }

          .panel-logo {
            font-size: 13px;
            font-weight: 700;
            color: #3b82f6;
            letter-spacing: -0.3px;
            pointer-events: none; /* don't interrupt drag */
          }

          /* Drag hint — subtle dots on the left of the header */
          .drag-dots {
            display: flex;
            flex-direction: column;
            gap: 3px;
            margin-right: 8px;
            pointer-events: none;
          }
          .drag-dots span {
            display: flex;
            gap: 3px;
          }
          .drag-dots span::before,
          .drag-dots span::after {
            content: '';
            display: block;
            width: 3px;
            height: 3px;
            border-radius: 50%;
            background: #3a3f50;
          }

          .panel-close {
            background: none;
            border: none;
            cursor: pointer;
            color: #6b7280;
            font-size: 14px;
            line-height: 1;
            padding: 4px 6px;
            border-radius: 4px;
            transition: background 150ms, color 150ms;
            /* Prevent the close button click from starting a drag */
            pointer-events: all;
          }
          .panel-close:hover { background: #242836; color: #e4e4e7; }

          /* ── Body ───────────────────────────────────────────────── */
          .panel-body { padding: 14px 16px; }

          .step-badge {
            display: inline-block;
            font-size: 10px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.8px;
            color: #3b82f6;
            margin-bottom: 8px;
          }

          .status-row {
            display: flex;
            align-items: flex-start;
            gap: 8px;
          }

          .status-icon { flex-shrink: 0; margin-top: 2px; }

          .spinner {
            width: 12px;
            height: 12px;
            border: 2px solid rgba(59, 130, 246, 0.3);
            border-top-color: #3b82f6;
            border-radius: 50%;
            animation: spin 0.7s linear infinite;
          }

          .dot-success {
            width: 10px;
            height: 10px;
            background: #34d399;
            border-radius: 50%;
            margin-top: 1px;
          }

          @keyframes spin { to { transform: rotate(360deg); } }

          .status-text {
            font-size: 13px;
            color: #e4e4e7;
            line-height: 1.5;
          }

          .error-box {
            margin-top: 10px;
            padding: 8px 10px;
            background: rgba(248, 113, 113, 0.1);
            border: 1px solid rgba(248, 113, 113, 0.3);
            border-radius: 6px;
            font-size: 12px;
            color: #f87171;
            line-height: 1.5;
            display: none;
          }
          .error-box.visible { display: block; }
        </style>

        <div class="panel">
          <div class="panel-header" id="drag-handle">
            <div class="drag-dots" aria-hidden="true">
              <span></span><span></span><span></span>
            </div>
            <span class="panel-logo">KoinX</span>
            <button class="panel-close" aria-label="Dismiss">✕</button>
          </div>
          <div class="panel-body">
            <div class="step-badge" id="step-badge"></div>
            <div class="status-row">
              <div class="status-icon" id="status-icon">
                <div class="spinner"></div>
              </div>
              <div class="status-text" id="status-text">Initialising...</div>
            </div>
            <div class="error-box" id="error-box"></div>
          </div>
        </div>
      `;

      this._stepEl   = this._shadow.getElementById('step-badge');
      this._statusEl = this._shadow.getElementById('status-text');
      this._iconEl   = this._shadow.getElementById('status-icon');
      this._errorEl  = this._shadow.getElementById('error-box');

      // ── Close button ────────────────────────────────────────────────────
      this._shadow.querySelector('.panel-close').addEventListener('click', (e) => {
        e.stopPropagation(); // don't trigger drag start
        this._dismissed = true;
        this._host.style.display = 'none';
      });

      // ── Drag — mousedown on header ───────────────────────────────────────
      const dragHandle = this._shadow.getElementById('drag-handle');

      dragHandle.addEventListener('mousedown', (e) => {
        // Ignore clicks on the close button
        if (e.target.closest && e.target.closest('.panel-close')) return;

        e.preventDefault(); // prevent text selection while dragging

        // Convert bottom/right positioning to top/left so arithmetic is easy
        this._switchToTopLeft();

        const rect = this._host.getBoundingClientRect();
        // Offset = where inside the panel the user clicked
        this._dragOffsetX = e.clientX - rect.left;
        this._dragOffsetY = e.clientY - rect.top;
        this._dragging    = true;

        dragHandle.classList.add('dragging');

        // Listen on document so the drag continues even if cursor leaves panel
        document.addEventListener('mousemove', this._onMouseMove);
        document.addEventListener('mouseup',   this._onMouseUp);
      });

      document.body.appendChild(this._host);
    }

    // ── Convert CSS bottom/right to top/left (called once on first drag) ──
    _switchToTopLeft() {
      const rect = this._host.getBoundingClientRect();
      this._host.style.bottom = 'unset';
      this._host.style.right  = 'unset';
      this._host.style.top    = rect.top  + 'px';
      this._host.style.left   = rect.left + 'px';
    }

    // ── Drag move ──────────────────────────────────────────────────────────
    _onMouseMove(e) {
      if (!this._dragging) return;

      let newX = e.clientX - this._dragOffsetX;
      let newY = e.clientY - this._dragOffsetY;

      // Clamp: keep panel fully within the viewport
      const panelH = this._host.offsetHeight;
      newX = Math.max(0, Math.min(newX, window.innerWidth  - PANEL_WIDTH));
      newY = Math.max(0, Math.min(newY, window.innerHeight - panelH));

      this._host.style.left = newX + 'px';
      this._host.style.top  = newY + 'px';
    }

    // ── Drag end ───────────────────────────────────────────────────────────
    _onMouseUp() {
      if (!this._dragging) return;
      this._dragging = false;

      const dragHandle = this._shadow && this._shadow.getElementById('drag-handle');
      if (dragHandle) dragHandle.classList.remove('dragging');

      document.removeEventListener('mousemove', this._onMouseMove);
      document.removeEventListener('mouseup',   this._onMouseUp);
    }

    // ── Public API ─────────────────────────────────────────────────────────

    update({ step, status, done = false, error } = {}) {
      if (!this._host) this.mount();
      if (this._dismissed) return;

      if (step !== undefined) {
        this._stepEl.textContent = STEP_LABELS[step] || '';
      }

      if (status !== undefined) {
        this._statusEl.textContent = status; // textContent — XSS-safe

        this._iconEl.innerHTML = done
          ? '<div class="dot-success"></div>'
          : '<div class="spinner"></div>';
      }

      if (error !== undefined) {
        if (error === null || error === '') {
          this._errorEl.textContent = '';
          this._errorEl.classList.remove('visible');
        } else {
          this._errorEl.textContent = error; // textContent — XSS-safe
          this._errorEl.classList.add('visible');
        }
      }
    }

    unmount() {
      // Clean up document-level listeners before removing the element
      document.removeEventListener('mousemove', this._onMouseMove);
      document.removeEventListener('mouseup',   this._onMouseUp);

      if (this._host) {
        this._host.remove();
        this._host = null;
      }
    }
  }

  window.KoinXOverlay = KoinXOverlay;
})();