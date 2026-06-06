/**
 * Bottom-left Legend floating widget (Task E).
 *
 * Vanilla-JS port of the React prototype's <Legend> block at
 * `docs/assets/effector-map-handoff/app.jsx` lines 327-361. The widget
 * is a small floating panel anchored to the bottom-left of the
 * `.tp-graph` host. It explains the three node-kind swatches the
 * operator sees on the canvas (Hub / Grow Unit / Effector) plus the
 * two edge states (on-flowing vs off) and a one-line interaction hint
 * (drag / wheel / click) along the bottom.
 *
 * Purely presentational — takes no live data and exposes no
 * subscriptions. Mounting and unmounting are the caller's
 * responsibility; Task G's tweaks panel will gate visibility via a
 * `showLegend` setting (the prototype's `t.showLegend` toggle) but for
 * now the page.mjs boot always mounts it.
 *
 * ─── Label divergence from the prototype ────────────────────────────
 *
 * The prototype shipped these row labels (with trailing qualifiers):
 *
 *     ● MLSS Hub · whole-room
 *     ● Grow Unit · per-plant
 *     ● Effector · actuator
 *
 * The user's design note flagged a future multi-hub world:
 *   "in the future we might have multiple central hubs, i.e. one per
 *    area, one per room."
 *
 * The "· whole-room" qualifier reads correctly for today's single-hub
 * install but stops being accurate the moment a second hub lands —
 * a per-area or per-room hub isn't necessarily "whole-room" any more.
 * To keep the legend honest for both today (1 hub) and tomorrow
 * (N hubs), we drop the qualifier entirely. The grow + effector rows
 * also lose their suffixes for visual symmetry — having only one row
 * say "Hub" while the others kept "· per-plant" / "· actuator" would
 * look like an oversight.
 *
 * This divergence vs the prototype is INTENTIONAL — the row labels
 * are now just the kind name. Reverting requires touching only the
 * three `_kindRow()` calls in `renderLegend()`.
 *
 * ─── CSS token note ─────────────────────────────────────────────────
 *
 * The prototype uses `--node-hub`, `--node-grow`, `--node-eff`,
 * `--status-nominal`, `--status-off`. The MLSS codebase doesn't
 * declare those — the canonical tokens here are the AstroUXDS-derived
 * `--color-status-standby` (hub), `--color-status-normal` (grow / on),
 * `--color-status-serious` (effector), `--color-status-off` (off).
 * The legend stylesheet uses those tokens directly so the swatches
 * match every other place those colours show up (card stripes,
 * status pills, mode buttons).
 */


/**
 * Build one node-kind row: swatch + label.
 *
 * @param {Document} doc
 * @param {string} kindSlug  "hub" | "grow" | "effector" — drives the
 *                           swatch's CSS class so the colour token
 *                           lookup happens in the stylesheet rather
 *                           than via inline styles.
 * @param {string} label     Human-readable kind name.
 * @returns {HTMLDivElement}
 */
function _kindRow(doc, kindSlug, label) {
  const row = doc.createElement("div");
  row.className = "tp-legend-row";

  const swatch = doc.createElement("span");
  swatch.className = `tp-legend-swatch tp-legend-swatch-${kindSlug}`;
  row.appendChild(swatch);

  const text = doc.createElement("span");
  text.className = "tp-legend-label";
  text.textContent = label;
  row.appendChild(text);

  return row;
}


/**
 * Build the "edge on / flowing" row. The swatch is an outlined box
 * (transparent fill, status-nominal border) with a 6×1 inner line that
 * mirrors how an active edge looks on the canvas.
 *
 * @param {Document} doc
 * @returns {HTMLDivElement}
 */
function _edgeOnRow(doc) {
  const row = doc.createElement("div");
  row.className = "tp-legend-row";

  const swatch = doc.createElement("span");
  swatch.className = "tp-legend-swatch is-edge";
  // Inner 6×1 line — visualises the active stroke inside the outlined
  // box. The stylesheet drives width/height/background so this stays
  // a pure marker element.
  const inner = doc.createElement("i");
  inner.className = "tp-legend-edge-line";
  swatch.appendChild(inner);
  row.appendChild(swatch);

  const text = doc.createElement("span");
  text.className = "tp-legend-label";
  text.textContent = "Edge · on / flowing";
  row.appendChild(text);

  return row;
}


/**
 * Build the "edge off" row — an empty outlined box in the off colour.
 *
 * @param {Document} doc
 * @returns {HTMLDivElement}
 */
function _edgeOffRow(doc) {
  const row = doc.createElement("div");
  row.className = "tp-legend-row";

  const swatch = doc.createElement("span");
  swatch.className = "tp-legend-swatch is-edge is-off";
  row.appendChild(swatch);

  const text = doc.createElement("span");
  text.className = "tp-legend-label";
  text.textContent = "Edge · off";
  row.appendChild(text);

  return row;
}


/**
 * Render the floating Legend widget.
 *
 * The widget is positioned absolute by `.tp-legend` in topology.css —
 * the caller mounts it into the `.tp-graph` host and CSS pins it to
 * the bottom-left corner. Re-running render() produces a brand-new
 * element each call; the caller is responsible for swap/replace if
 * they want a single instance.
 *
 * @param {object} [options]
 * @param {Document} [options.ownerDocument=document]
 * @returns {HTMLDivElement} The root `.tp-legend` element.
 */
export function renderLegend({ ownerDocument } = {}) {
  const doc = ownerDocument || document;

  const root = doc.createElement("div");
  root.className = "tp-legend";

  // Header — "Legend" cap, small uppercase.
  const header = doc.createElement("div");
  header.className = "tp-legend-header";
  header.textContent = "Legend";
  root.appendChild(header);

  // Three node-kind rows. See file header for why the prototype's
  // trailing qualifiers ("· whole-room" / "· per-plant" / "· actuator")
  // are intentionally dropped here.
  root.appendChild(_kindRow(doc, "hub", "MLSS Hub"));
  root.appendChild(_kindRow(doc, "grow", "Grow Unit"));
  root.appendChild(_kindRow(doc, "effector", "Effector"));

  // Two edge-state rows — visual separator from the kind rows is
  // handled by `.tp-legend-row.is-edge-group` (first edge row carries
  // the extra `is-edge-group` to spread top margin via CSS).
  const edgeOn = _edgeOnRow(doc);
  edgeOn.classList.add("is-edge-group");
  root.appendChild(edgeOn);
  root.appendChild(_edgeOffRow(doc));

  // Footer — 9px monospace interaction hint, muted text. The
  // stylesheet drives the font/colour so this stays a plain string.
  const hint = doc.createElement("div");
  hint.className = "tp-legend-hint";
  hint.textContent = "drag nodes · wheel to zoom · click to configure";
  root.appendChild(hint);

  return root;
}
