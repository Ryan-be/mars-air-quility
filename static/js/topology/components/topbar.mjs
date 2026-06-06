/**
 * Telemetry topbar component (Phase 7 Task 7.1).
 *
 * The chrome row stamped into `#tp-topbar-host` at boot. Layout:
 *
 *   <header class="tp-topbar-inner">
 *     <div class="tp-brand">MLSS · NODE MAP</div>
 *
 *     <div class="tp-stat">…Hub Status pill / nominal…</div>
 *     <div class="tp-stat">…Grows: 2…</div>
 *     <div class="tp-stat">…Effectors: 4…</div>
 *     <div class="tp-stat">…Active: 1…</div>
 *     <div class="tp-stat">…Auto vs Forced: 3 / 1…</div>
 *
 *     <button data-action="rearrange">⟲ Re-arrange</button>
 *     <div class="tp-display-options-cell">
 *       <button data-action="display-options" aria-haspopup="true"
 *               aria-expanded="false">⚙ Display options</button>
 *       <div class="tp-display-dropdown" hidden></div>     ← page.mjs fills
 *     </div>
 *     <button data-action="recenter">⌖ Recenter</button>
 *     <div class="tp-zoom-widget">
 *       <button data-action="zoom-in">+</button>
 *       <span class="tp-zoom-level">90%</span>
 *       <button data-action="zoom-out">−</button>
 *     </div>
 *     <button data-action="add-effector">+ Add effector</button>   ← admin
 *   </header>
 *
 * Pure renderer — never opens an SSE channel, never starts a setInterval.
 *
 * Mission Time was originally the leftmost cell (T+HH:MM:SS relative
 * to service start) but operator feedback flagged it as decorative
 * noise. Removed entirely — the topbar shows 5 stat cells now.
 *
 * The `+ Add effector` button is admin-gated client-side (the gate
 * mirrors the server-side `@require_role("admin")` on POST
 * /api/effectors). Hiding the button keeps non-admins from getting a
 * 403 on click; defence in depth.
 *
 * The +/level%/− zoom widget gives the operator a discoverable click
 * affordance that mirrors the wheel-zoom path. The widget exposes an
 * `updateZoomLevel(k)` helper on the returned root element so the boot
 * orchestrator can refresh the level readout on every wheel tick
 * without a full topbar re-render (which would churn the entire row
 * 5x per second on trackpad scroll).
 *
 * ─── Display options dropdown (Task H) ─────────────────────────────
 *
 * The ⚙ Display options button anchors a click-to-toggle dropdown that
 * hosts the canvas-appearance controls (previously a floating bottom-
 * right Tweaks panel). The topbar OWNS the open/close state — it adds
 * a document-level pointerdown listener while open to detect outside
 * clicks, and an ESC listener so the operator can close without
 * mousing back to the button. The PAGE owns the dropdown's contents:
 * page.mjs hands the topbar a fully-built panel via
 * `setDisplayOptionsContent(node)` once at startup, so internal panel
 * state (focus, in-progress radio change) survives open/close cycles.
 */


function _renderStatCell(doc, labelText, valueText, valueRole) {
  const cell = doc.createElement("div");
  cell.className = "tp-stat";

  const label = doc.createElement("span");
  label.className = "tp-stat-label";
  label.textContent = labelText;
  cell.appendChild(label);

  const value = doc.createElement("span");
  value.className = "tp-stat-value";
  value.textContent = valueText;
  // Optional data-role lets the boot's SSE handlers target a single
  // cell's text without re-rendering the whole topbar. Phase 10 uses
  // this for the "Hub Status" cell that follows health_update events.
  if (valueRole) value.dataset.role = valueRole;
  cell.appendChild(value);
  return cell;
}


function _renderActionButton(doc, action, label, onClick) {
  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "tp-topbar-btn";
  btn.dataset.action = action;
  btn.textContent = label;
  btn.addEventListener("click", () => {
    if (typeof onClick === "function") onClick();
  });
  return btn;
}


/**
 * Render the topology telemetry topbar.
 *
 * @param {object} opts
 * @param {object} opts.stats         Result of `computeStats(nodes)`.
 * @param {boolean} opts.isAdmin      Show the `+ Add effector` button when true.
 * @param {Function} opts.onRearrange Click handler for the ⟲ button.
 * @param {Function} opts.onRecenter  Click handler for the ⌖ button.
 * @param {Function} opts.onZoomIn    Click handler for the + zoom button.
 * @param {Function} opts.onZoomOut   Click handler for the − zoom button.
 * @param {number}   [opts.zoomLevel=1.0] Current viewport.k for the level readout.
 * @param {Function} opts.onAddEffector Click handler for the + button.
 * @param {Function} [opts.onOpenDisplayOptions] Called ONCE after mount
 *        with the `.tp-display-dropdown` container element so the caller
 *        can append the panel's controls to it. The topbar owns the
 *        container's open/close state; the caller owns its contents.
 * @param {Document} [opts.doc=document] Owner document (tests pass JSDOM).
 * @returns {HTMLElement} The `<header class="tp-topbar-inner">` element.
 *   The returned element carries an `updateZoomLevel(k)` method that
 *   re-paints just the `.tp-zoom-level` span — used by the page boot to
 *   refresh the readout on every wheel tick without a full re-render.
 *   It also carries `setDisplayOptionsContent(node)` to swap the
 *   dropdown's contents and `closeDisplayOptions()` to close externally.
 */
export function renderTopbar({
  stats,
  isAdmin = false,
  onRearrange = () => {},
  onRecenter = () => {},
  onZoomIn = () => {},
  onZoomOut = () => {},
  zoomLevel = 1.0,
  onAddEffector = () => {},
  onOpenDisplayOptions = null,
  doc = document,
} = {}) {
  const root = doc.createElement("header");
  root.className = "tp-topbar-inner";

  // ── Left: brand cell ────────────────────────────────────────────────
  const brand = doc.createElement("div");
  brand.className = "tp-brand";
  // Middle-dot separator matches the prototype + `templates/base.html`'s
  // gsb-app-name "MLSS" treatment. Plain ASCII would render as a hyphen
  // and break the design intent.
  brand.textContent = "MLSS · NODE MAP";
  root.appendChild(brand);

  // ── Middle: 5 telemetry cells ───────────────────────────────────────
  // (Mission Time cell removed per operator feedback — decorative noise.)

  // Hub Status — derived label rather than a numeric. The boot
  // orchestrator's `onHealthUpdate` SSE handler targets the
  // `data-role="hub-status"` value cell so a live health flip lands
  // here without re-rendering the whole topbar.
  root.appendChild(_renderStatCell(doc, "Hub Status", "Nominal",
    "hub-status"));

  // Pure node-count rollups from computeStats(nodes).
  root.appendChild(_renderStatCell(doc, "Grows",
    String(stats.grows ?? 0)));
  root.appendChild(_renderStatCell(doc, "Effectors",
    String(stats.effectors ?? 0)));
  root.appendChild(_renderStatCell(doc, "Active",
    String(stats.active ?? 0)));
  // Auto vs Forced is the only compound cell. Format "N / M" so the
  // operator can scan auto vs override ratio at a glance.
  root.appendChild(_renderStatCell(doc, "Auto vs Forced",
    `${stats.auto ?? 0} / ${stats.forced ?? 0}`));

  // ── Right: action buttons ──────────────────────────────────────────
  // Spacer pushes the buttons to the right edge. Display:flex on the
  // root + margin-left:auto on the first action makes this a one-cell
  // job rather than requiring a wrapper div.
  const actions = doc.createElement("div");
  actions.className = "tp-topbar-actions";
  root.appendChild(actions);

  // ⟲ Re-arrange — always visible. The icon glyph is a U+27F2 anticlockwise
  // gapped circle arrow; the textContent reads "⟲ Re-arrange" so screen
  // readers pick up the verb.
  actions.appendChild(_renderActionButton(
    doc, "rearrange", "⟲ Re-arrange", onRearrange,
  ));

  // ── ⚙ Display options dropdown (Task H) ──────────────────────────
  // Lives between Re-arrange and Recenter. The cell wrapper carries
  // `position: relative` (via CSS) so the absolutely-positioned
  // dropdown anchors to the button rather than the whole topbar.
  const displayCell = doc.createElement("div");
  displayCell.className = "tp-display-options-cell";

  const displayBtn = doc.createElement("button");
  displayBtn.type = "button";
  displayBtn.className = "tp-topbar-btn tp-display-options-btn";
  displayBtn.dataset.action = "display-options";
  displayBtn.setAttribute("aria-haspopup", "true");
  displayBtn.setAttribute("aria-expanded", "false");
  // Icon + label spans so the CSS can target each piece individually
  // (e.g. tighten icon spacing without affecting the label kerning).
  const dispIcon = doc.createElement("span");
  dispIcon.className = "tp-display-options-icon";
  dispIcon.textContent = "⚙";
  const dispLabel = doc.createElement("span");
  dispLabel.className = "tp-display-options-label";
  dispLabel.textContent = "Display options";
  displayBtn.appendChild(dispIcon);
  displayBtn.appendChild(dispLabel);
  displayCell.appendChild(displayBtn);

  const displayDropdown = doc.createElement("div");
  displayDropdown.className = "tp-display-dropdown";
  displayDropdown.hidden = true;
  displayCell.appendChild(displayDropdown);

  actions.appendChild(displayCell);

  // ── Open/close mechanics ────────────────────────────────────────
  // The topbar owns the dropdown state. Document-level outside-click +
  // ESC listeners are attached only WHILE OPEN to avoid leaking
  // listeners across boot cycles (tests re-run boot() against a fresh
  // DOM so a sticky document listener would survive into the next
  // test).
  let _outsidePointerHandler = null;
  let _keyHandler = null;

  function _isOpen() {
    return !displayDropdown.hidden;
  }

  function _closeDropdown() {
    if (!_isOpen()) return;
    displayDropdown.hidden = true;
    displayBtn.setAttribute("aria-expanded", "false");
    if (_outsidePointerHandler) {
      doc.removeEventListener("pointerdown", _outsidePointerHandler, true);
      _outsidePointerHandler = null;
    }
    if (_keyHandler) {
      doc.removeEventListener("keydown", _keyHandler, true);
      _keyHandler = null;
    }
  }

  function _openDropdown() {
    if (_isOpen()) return;
    displayDropdown.hidden = false;
    displayBtn.setAttribute("aria-expanded", "true");
    // Outside-click closes the dropdown — capture phase so we see the
    // event before any inner stopPropagation runs. We check the
    // composed path via `.closest()` so a click on the button itself
    // (which we let through to its own click handler for toggle) or
    // inside the dropdown (which the operator expects to keep the
    // panel open) doesn't trigger a close.
    _outsidePointerHandler = (ev) => {
      const t = ev.target;
      if (t && typeof t.closest === "function" && t.closest(
        ".tp-display-options-btn, .tp-display-dropdown",
      )) {
        return;
      }
      _closeDropdown();
    };
    doc.addEventListener("pointerdown", _outsidePointerHandler, true);
    // ESC anywhere on the page closes the dropdown — saves the operator
    // a round-trip to the button. Capture phase mirrors the pointerdown
    // listener so an inner stopPropagation can't swallow ESC.
    _keyHandler = (ev) => {
      if (ev.key === "Escape" || ev.key === "Esc") {
        _closeDropdown();
      }
    };
    doc.addEventListener("keydown", _keyHandler, true);
  }

  function _toggleDropdown() {
    if (_isOpen()) {
      _closeDropdown();
    } else {
      _openDropdown();
    }
  }

  displayBtn.addEventListener("click", (ev) => {
    // stopPropagation so the outside-click capture listener (attached
    // to the document AT capture phase) doesn't immediately fire on
    // the same click and close what we just opened.
    ev.stopPropagation();
    _toggleDropdown();
  });

  // ⌖ Recenter — U+2316 position indicator glyph.
  actions.appendChild(_renderActionButton(
    doc, "recenter", "⌖ Recenter", onRecenter,
  ));

  // +/level%/− zoom widget. Sits between Recenter and Add Effector so
  // the tab order reads rearrange → display options → recenter → zoom
  // in → level → zoom out → add. Buttons share the .tp-topbar-btn
  // visual language but get an extra .tp-zoom-widget-btn class so the
  // CSS can tighten padding (single-glyph buttons want a more square
  // hit target than the wider verb buttons).
  const zoomWidget = doc.createElement("div");
  zoomWidget.className = "tp-zoom-widget";

  const zoomIn = doc.createElement("button");
  zoomIn.type = "button";
  zoomIn.className = "tp-topbar-btn tp-zoom-widget-btn";
  zoomIn.dataset.action = "zoom-in";
  zoomIn.setAttribute("aria-label", "Zoom in");
  zoomIn.textContent = "+";
  zoomIn.addEventListener("click", () => {
    if (typeof onZoomIn === "function") onZoomIn();
  });
  zoomWidget.appendChild(zoomIn);

  const levelSpan = doc.createElement("span");
  levelSpan.className = "tp-zoom-level";
  // aria-live=polite so a screen reader catches the new percentage
  // without preempting whatever the operator was reading.
  levelSpan.setAttribute("aria-live", "polite");
  levelSpan.textContent = `${Math.round((zoomLevel ?? 1) * 100)}%`;
  zoomWidget.appendChild(levelSpan);

  const zoomOut = doc.createElement("button");
  zoomOut.type = "button";
  zoomOut.className = "tp-topbar-btn tp-zoom-widget-btn";
  zoomOut.dataset.action = "zoom-out";
  zoomOut.setAttribute("aria-label", "Zoom out");
  // U+2212 MINUS SIGN — matches the prototype's `−` (not a hyphen).
  zoomOut.textContent = "−";
  zoomOut.addEventListener("click", () => {
    if (typeof onZoomOut === "function") onZoomOut();
  });
  zoomWidget.appendChild(zoomOut);

  actions.appendChild(zoomWidget);

  // Expose a tiny updater on the root so the boot's setupZoom path
  // can refresh the level readout on every wheel tick without going
  // through a full renderTopbar() rebuild. Updating a single span's
  // textContent is two orders of magnitude cheaper than rebuilding
  // ~15 elements and re-binding their click handlers.
  root.updateZoomLevel = (k) => {
    levelSpan.textContent = `${Math.round((k ?? 1) * 100)}%`;
  };

  // Display options API exposed on the root — the page boot calls
  // setDisplayOptionsContent() ONCE at startup with the populated
  // panel; subsequent open/close cycles re-use the same DOM subtree
  // so the operator's in-progress focus / hover / radio state survives.
  root.setDisplayOptionsContent = (node) => {
    displayDropdown.replaceChildren(node);
  };
  root.closeDisplayOptions = () => _closeDropdown();

  // + Add effector — admin only. Server-side @require_role("admin")
  // already gates POST /api/effectors; hiding the button is purely
  // visual reveal.
  if (isAdmin) {
    actions.appendChild(_renderActionButton(
      doc, "add-effector", "+ Add effector", onAddEffector,
    ));
  }

  // Fire onOpenDisplayOptions ONCE after mount so the caller can fill
  // the dropdown with its panel. We pass the container itself rather
  // than calling setDisplayOptionsContent so a caller that appends
  // multiple children (or wants to mount + later swap) has the option.
  if (typeof onOpenDisplayOptions === "function") {
    onOpenDisplayOptions(displayDropdown);
  }

  return root;
}
