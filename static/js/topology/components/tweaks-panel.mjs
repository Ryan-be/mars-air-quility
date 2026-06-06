/**
 * Display options panel (Task H — formerly the floating Tweaks panel).
 *
 * Vanilla-JS port of the React prototype's <TweaksPanel> at
 * `docs/assets/effector-map-handoff/tweaks-panel.jsx`. The panel lets
 * the operator change canvas appearance settings without leaving the
 * topology page; choices persist to localStorage so they survive
 * reload (the persistence lives in ./tweaks-store.mjs — the panel
 * itself stays a pure renderer + onChange caller).
 *
 * ─── Placement (Task H change) ─────────────────────────────────────
 *
 * Earlier revisions floated this panel in the bottom-right corner of
 * the canvas. Operator feedback flagged that as "just randomly plonked
 * there" — the panel now lives as the contents of a TOPBAR DROPDOWN
 * anchored to a "⚙ Display options" button between Re-arrange and
 * Recenter. Open/close mechanics + outside-click handling live in
 * the topbar (components/topbar.mjs); this module just renders the
 * inner control surface and reports control changes via onChange.
 *
 * Because the topbar now owns the dropdown's open/close state, the
 * panel no longer carries its own collapse button — the operator
 * closes the dropdown by clicking the button again, clicking outside,
 * or hitting ESC.
 *
 * ─── Sections ──────────────────────────────────────────────────────
 *
 * Three sections, in order:
 *
 *   Topology — Edge Style (straight / ortho / bezier),
 *              Live Feel  (subtle / medium / heavy)
 *   Nodes    — Card Style (outline / solid),
 *              Density    (compact / regular)
 *   Canvas   — Background (dots / grid / grid-fine / stars / base),
 *              Legend toggle,
 *              Minimap toggle
 *
 * ─── Divergence vs prototype ───────────────────────────────────────
 *
 * The prototype exposes additional knobs (Color coding, Iconography,
 * a draggable panel position, and host-protocol postMessage wiring)
 * that this port intentionally drops:
 *
 *   - colorMode / icons — the cards use a fixed AstroUXDS-derived
 *     palette and icon set in production; flipping these mid-session
 *     would churn the visual language of the whole topology page.
 *
 *   - draggable position + clampToViewport — the panel anchors to a
 *     topbar button now; the operator doesn't move it.
 *
 *   - postMessage host protocol (__edit_mode_*) — the prototype's
 *     Omelette host is not on the page; the panel is always visible.
 *
 * ─── CSS class prefix ──────────────────────────────────────────────
 *
 * `tp-display-panel` (was `tp-tweaks`, Task H rename) — keeps every
 * selector inside the .tp- topology namespace alongside the legend +
 * minimap.
 */


/**
 * The persisted-tweak defaults. Re-exported by tweaks-store.mjs so the
 * load helper can merge stored values onto the same source of truth.
 * Public so the page boot can pull defaults without re-importing the
 * store module.
 *
 * The export name TWEAK_DEFAULTS + the localStorage key
 * `mlss.topology.tweaks` are deliberately UNCHANGED across the Task H
 * rename — renaming the storage shape would invalidate every operator's
 * persisted settings. The user-facing label moved; the wire format did
 * not.
 */
export const TWEAK_DEFAULTS = {
  edgeStyle: "bezier",
  liveFeel: "medium",
  nodeStyle: "outline",
  density: "regular",
  background: "dots",
  showLegend: true,
  showMinimap: false,
};


/**
 * Build a section heading row.
 *
 * @param {string} label   Section name ("Topology" / "Nodes" / "Canvas").
 * @param {Document} doc
 * @returns {HTMLDivElement}
 */
function _section(label, doc) {
  const row = doc.createElement("div");
  row.className = "tp-display-panel-section";
  row.textContent = label;
  return row;
}


/**
 * Build a segmented-control radio row.
 *
 * The control renders as a horizontal strip of N buttons; the active
 * value carries `data-active="1"` so the CSS lights it up. Clicking a
 * button calls `onChange(value)` AND mutates the row's own button
 * states in-place — the panel doesn't get a full re-render on every
 * tweak (the wire-up calls onChange to set the data-attributes on the
 * graph host; the panel's own visual state is local to this row).
 *
 * @param {object} args
 * @param {string} args.label    Label text shown above the control.
 * @param {string} args.value    Current selected value.
 * @param {string[]} args.options
 * @param {(v: string) => void} args.onChange
 * @param {Document} args.doc
 * @returns {HTMLDivElement}
 */
function _radio({ label, value, options, onChange, doc }) {
  const row = doc.createElement("div");
  row.className = "tp-display-panel-row";

  const lbl = doc.createElement("div");
  lbl.className = "tp-display-panel-label";
  const labelText = doc.createElement("span");
  labelText.textContent = label;
  lbl.appendChild(labelText);
  const valText = doc.createElement("span");
  valText.className = "tp-display-panel-val";
  valText.textContent = value;
  lbl.appendChild(valText);
  row.appendChild(lbl);

  const seg = doc.createElement("div");
  seg.className = "tp-display-panel-seg";
  seg.setAttribute("role", "radiogroup");
  row.appendChild(seg);

  const buttons = options.map((opt) => {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "tp-display-panel-seg-btn";
    btn.dataset.value = opt;
    btn.dataset.active = opt === value ? "1" : "0";
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(opt === value));
    btn.textContent = opt;
    seg.appendChild(btn);
    return btn;
  });

  // Click handler — fire onChange + flip the local active marker so
  // the visual state tracks the choice without waiting on a full
  // panel re-render.
  for (const btn of buttons) {
    btn.addEventListener("click", () => {
      const v = btn.dataset.value;
      for (const b of buttons) {
        b.dataset.active = b.dataset.value === v ? "1" : "0";
        b.setAttribute("aria-checked", String(b.dataset.value === v));
      }
      valText.textContent = v;
      onChange(v);
    });
  }

  return row;
}


/**
 * Build a label + pill-toggle row.
 *
 * The pill-toggle is a 32×18 button carrying `data-on="0"|"1"`; the
 * CSS rule paints the green accent on the `1` state. Clicking flips
 * the data-attribute in-place and fires `onChange(newBool)`.
 *
 * @param {object} args
 * @param {string} args.label
 * @param {boolean} args.value
 * @param {(v: boolean) => void} args.onChange
 * @param {Document} args.doc
 * @returns {HTMLDivElement}
 */
function _toggle({ label, value, onChange, doc }) {
  const row = doc.createElement("div");
  row.className = "tp-display-panel-row tp-display-panel-row-h";

  const lbl = doc.createElement("div");
  lbl.className = "tp-display-panel-label";
  const labelText = doc.createElement("span");
  labelText.textContent = label;
  lbl.appendChild(labelText);
  row.appendChild(lbl);

  const btn = doc.createElement("button");
  btn.type = "button";
  btn.className = "tp-display-panel-toggle-btn";
  btn.dataset.on = value ? "1" : "0";
  btn.setAttribute("role", "switch");
  btn.setAttribute("aria-checked", String(!!value));
  // Inner knob — the CSS slides this via transform when data-on flips.
  const knob = doc.createElement("i");
  btn.appendChild(knob);
  row.appendChild(btn);

  btn.addEventListener("click", () => {
    const next = btn.dataset.on !== "1";
    btn.dataset.on = next ? "1" : "0";
    btn.setAttribute("aria-checked", String(next));
    onChange(next);
  });

  return row;
}


/**
 * Render the Display options panel.
 *
 * The returned root is `.tp-display-panel` — caller mounts it inside the
 * topbar's `.tp-display-dropdown` container (the topbar exposes
 * `setDisplayOptionsContent(node)` to do this). Re-running
 * renderDisplayOptionsPanel produces a brand-new element; the caller
 * mounts it once and re-uses the same instance across open/close cycles
 * so local control state (focus, in-progress radio change) survives.
 *
 * @param {object} args
 * @param {object} [args.initial]   Overrides merged onto TWEAK_DEFAULTS.
 * @param {(key: string, value: any, allTweaks: object) => void} args.onChange
 *        Fires on every control change. `key` is the changed setting,
 *        `value` is the new value, `allTweaks` is the full current
 *        settings object (so persistence + apply both have everything).
 * @param {Document} [args.ownerDocument=document]
 * @returns {HTMLDivElement}
 */
export function renderDisplayOptionsPanel(
  { initial, onChange, ownerDocument } = {},
) {
  const doc = ownerDocument || document;
  const fire = typeof onChange === "function" ? onChange : () => {};
  // Local state — starts from TWEAK_DEFAULTS overlaid with initial.
  const state = { ...TWEAK_DEFAULTS, ...(initial || {}) };

  const root = doc.createElement("div");
  root.className = "tp-display-panel";

  // ── Header ──────────────────────────────────────────────────────
  // No collapse button — the topbar dropdown owns the open/close
  // state externally now (click button to toggle / outside-click / ESC).
  const head = doc.createElement("div");
  head.className = "tp-display-panel-head";
  const title = doc.createElement("div");
  title.className = "tp-display-panel-title";
  title.textContent = "Display options";
  head.appendChild(title);
  root.appendChild(head);

  // ── Body ────────────────────────────────────────────────────────
  const body = doc.createElement("div");
  body.className = "tp-display-panel-body";
  root.appendChild(body);

  // Shared handler — fires onChange with the changed key + the full
  // updated tweaks object. Mutates local state so subsequent reads
  // (e.g. the next control change) see the merged set.
  function _emit(key, value) {
    state[key] = value;
    fire(key, value, { ...state });
  }

  // ── Topology section ────────────────────────────────────────────
  body.appendChild(_section("Topology", doc));
  body.appendChild(_radio({
    label: "Edge style",
    value: state.edgeStyle,
    options: ["straight", "ortho", "bezier"],
    onChange: (v) => _emit("edgeStyle", v),
    doc,
  }));
  body.appendChild(_radio({
    label: "Live feel",
    value: state.liveFeel,
    options: ["subtle", "medium", "heavy"],
    onChange: (v) => _emit("liveFeel", v),
    doc,
  }));

  // ── Nodes section ───────────────────────────────────────────────
  body.appendChild(_section("Nodes", doc));
  body.appendChild(_radio({
    label: "Card style",
    value: state.nodeStyle,
    options: ["outline", "solid"],
    onChange: (v) => _emit("nodeStyle", v),
    doc,
  }));
  body.appendChild(_radio({
    label: "Density",
    value: state.density,
    options: ["compact", "regular"],
    onChange: (v) => _emit("density", v),
    doc,
  }));

  // ── Canvas section ──────────────────────────────────────────────
  body.appendChild(_section("Canvas", doc));
  body.appendChild(_radio({
    label: "Background",
    value: state.background,
    options: ["dots", "grid", "grid-fine", "stars", "base"],
    onChange: (v) => _emit("background", v),
    doc,
  }));
  body.appendChild(_toggle({
    label: "Legend",
    value: state.showLegend,
    onChange: (v) => _emit("showLegend", v),
    doc,
  }));
  body.appendChild(_toggle({
    label: "Minimap",
    value: state.showMinimap,
    onChange: (v) => _emit("showMinimap", v),
    doc,
  }));

  return root;
}
