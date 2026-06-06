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


// Both edge rows render mini-SVGs that share the EXACT classes
// (`tp-edge` / `tp-edge-flow` / `tp-edge-off`) the live canvas paints,
// so the swatches react automatically to every CSS rule that targets
// them — including the flow animation and the Display options panel's
// liveFeel stroke-width tweak. If a future tweak changes how on/off
// edges look on the canvas, these swatches change in lockstep.
const SVG_NS = "http://www.w3.org/2000/svg";


/**
 * Build a mini SVG line that uses the given edge class. The line spans
 * x=2..22 horizontally and sits at y=6 — fits inside a 24×12 viewBox.
 * Stroke colour is taken from the inline `stroke` attribute (not CSS)
 * so the swatch stays the legend's nominal/off green/grey even if a
 * future page background CSS rule inverts the canvas colour scheme.
 *
 * @param {Document} doc
 * @param {string} edgeClass `tp-edge`, `tp-edge tp-edge-off`, etc.
 * @param {string} stroke   Inline stroke colour (a CSS var() ref).
 * @returns {SVGSVGElement}
 */
function _edgeSwatchSvg(doc, edgeClass, stroke) {
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "tp-legend-edge-svg");
  svg.setAttribute("viewBox", "0 0 24 12");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "12");
  const path = doc.createElementNS(SVG_NS, "path");
  path.setAttribute("class", edgeClass);
  path.setAttribute("d", "M2 6 L22 6");
  path.setAttribute("stroke", stroke);
  svg.appendChild(path);
  return svg;
}


/**
 * Build the "edge on / flowing" row. The swatch is a mini SVG with two
 * stacked paths — a base `.tp-edge` and a `.tp-edge-flow` overlay —
 * matching exactly how a live "on" effector edge is drawn. The overlay
 * picks up the same `@keyframes tp-edge-flow-march` animation, so the
 * legend swatch literally animates in sync with the canvas.
 *
 * @param {Document} doc
 * @returns {HTMLDivElement}
 */
function _edgeOnRow(doc) {
  const row = doc.createElement("div");
  row.className = "tp-legend-row";

  const swatch = doc.createElement("span");
  swatch.className = "tp-legend-swatch is-edge";
  // Base line + flow overlay, both green.
  const onStroke = "var(--color-status-normal, #56f000)";
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "tp-legend-edge-svg");
  svg.setAttribute("viewBox", "0 0 24 12");
  svg.setAttribute("width", "24");
  svg.setAttribute("height", "12");
  const base = doc.createElementNS(SVG_NS, "path");
  base.setAttribute("class", "tp-edge");
  base.setAttribute("d", "M2 6 L22 6");
  base.setAttribute("stroke", onStroke);
  const flow = doc.createElementNS(SVG_NS, "path");
  flow.setAttribute("class", "tp-edge-flow");
  flow.setAttribute("d", "M2 6 L22 6");
  flow.setAttribute("stroke", onStroke);
  svg.appendChild(base);
  svg.appendChild(flow);
  swatch.appendChild(svg);
  row.appendChild(swatch);

  const text = doc.createElement("span");
  text.className = "tp-legend-label";
  text.textContent = "Edge · on / flowing";
  row.appendChild(text);

  return row;
}


/**
 * Build the "edge off" row. Mini SVG with a single `.tp-edge.tp-edge-off`
 * path, painting the same dashed-and-dimmed style the canvas shows for
 * manually-off effector edges.
 *
 * @param {Document} doc
 * @returns {HTMLDivElement}
 */
function _edgeOffRow(doc) {
  const row = doc.createElement("div");
  row.className = "tp-legend-row";

  const swatch = doc.createElement("span");
  swatch.className = "tp-legend-swatch is-edge is-off";
  swatch.appendChild(_edgeSwatchSvg(
    doc, "tp-edge tp-edge-off", "var(--color-status-off, #a4abb6)",
  ));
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
