/**
 * Topology graph renderer (Phase 5).
 *
 * Vanilla-JS port of `docs/assets/effector-map-handoff/graph.jsx`. The
 * graph is split across two stacked layers inside a transformed wrapper:
 *
 *   <div class="tp-graph-inner" style="transform: translate(x, y) scale(k)">
 *     <svg class="tp-graph-svg">
 *       <g class="tp-edges">
 *         <path class="tp-edge" />          ← Edges layer (SVG)
 *         ...
 *       </g>
 *     </svg>
 *     <div class="tp-nodes-layer">
 *       <div class="tp-node" data-node-id="..." style="left/top">
 *         ...                               ← Card content (filled by Phase 6)
 *       </div>
 *     </div>
 *   </div>
 *
 * Splitting edges (SVG) from nodes (HTML) gives us crisp form controls
 * inside the cards (buttons, focus rings) while still letting us draw
 * smooth vector lines between them.
 *
 * Pure helpers (`edgePath`, `anchorOn`, `edgeColorFor`) are exported
 * directly so they can be unit-tested without a DOM. The renderer
 * (`renderGraph`) takes `ownerDocument` so tests can pass a JSDOM
 * window without leaking globals.
 *
 * Pan / zoom / node-drag handlers (`setupPan`, `setupZoom`,
 * `setupNodeDrag`) are wired by the page boot after the initial render.
 * They use a `getViewport()` + `onChange(newViewport)` callback pair
 * (rather than a stateful object) so the page boot stays the single
 * source of truth for the current viewport.
 */

// Card sizes used for edge-anchor maths. Approximate — the real cards
// resize a bit based on content, but the edge anchor only needs to
// land near the card edge.
const NODE_CARD_W = 200;
const NODE_CARD_H = 100;

// Outset gap between the edge endpoint and the card boundary.
// `anchorOn` lands the line exactly on the card border; the renderer
// pushes each anchor `EDGE_OUTSET_PX` further outward so the visible
// stroke stops just outside the rounded border, leaving a clean gap.
// Exported so tests can assert "stops 6px outside the card edge"
// without baking the magic number into the test.
export const EDGE_OUTSET_PX = 6;

// Perpendicular bias for the direction-aware bezier handles. The
// handle projects 100% along the edge vector + this fraction of the
// magnitude on the perpendicular (vertical/horizontal) axis so a
// vertical edge gets a gentle S-curve instead of the wide horizontal
// loop the old "always horizontal handle" formula produced. 0.35 was
// picked by eye on the topology page — 0.2 felt flat, 0.5 made
// near-vertical edges bow too far.
export const BEZIER_PERP_BIAS = 0.35;


// ─── Pure edge maths ──────────────────────────────────────────────────


/**
 * Compute the SVG path `d` string between two points for a given edge
 * style. `straight` and `bezier` are the two production styles; the
 * prototype also has `ortho` (kept for completeness, not exposed in UI).
 *
 * @param {{x: number, y: number}} a Start point.
 * @param {{x: number, y: number}} b End point.
 * @param {"straight"|"bezier"|"ortho"} style Path style.
 * @returns {string} SVG path data.
 */
export function edgePath(a, b, style) {
  if (style === "ortho") {
    const midX = (a.x + b.x) / 2;
    return `M${a.x} ${a.y} L${midX} ${a.y} L${midX} ${b.y} L${b.x} ${b.y}`;
  }
  if (style === "bezier") {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    const handle = Math.min(160, Math.max(40, len * 0.4));
    if (len === 0) {
      return `M${a.x} ${a.y} C${a.x} ${a.y} ${b.x} ${b.y} ${b.x} ${b.y}`;
    }
    // Direction-aware handle: project mostly along the edge vector
    // with a small perpendicular bias so a vertical edge bows gently
    // rather than swinging out sideways like the old horizontal-only
    // handle did. For horizontal edges the perpendicular component is
    // ~0 (uy≈0), so the formula collapses to the previous behaviour.
    const ux = dx / len;
    const uy = dy / len;
    const c1x = a.x + ux * handle;
    const c1y = a.y + uy * handle * BEZIER_PERP_BIAS;
    const c2x = b.x - ux * handle;
    const c2y = b.y - uy * handle * BEZIER_PERP_BIAS;
    return `M${a.x} ${a.y} C${c1x} ${c1y} ${c2x} ${c2y} ${b.x} ${b.y}`;
  }
  return `M${a.x} ${a.y} L${b.x} ${b.y}`;
}


/**
 * Project the line from `node` toward `towards` onto the node's
 * bounding box and return the intersection point. Used so edges meet
 * the card edge rather than the (hidden) card centre.
 *
 * @param {{x: number, y: number}} node    Centre of the source node.
 * @param {{x: number, y: number}} towards Centre of the target node.
 * @param {number} [halfW] Half-width of the source card.
 * @param {number} [halfH] Half-height of the source card.
 * @returns {{x: number, y: number}}
 */
export function anchorOn(node, towards, halfW = NODE_CARD_W / 2, halfH = NODE_CARD_H / 2) {
  const dx = towards.x - node.x;
  const dy = towards.y - node.y;
  if (dx === 0 && dy === 0) return { x: node.x, y: node.y };
  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  const slope = absX === 0 ? Infinity : absY / absX;
  if (slope < halfH / halfW) {
    // Exits the left/right edge.
    const sx = dx > 0 ? 1 : -1;
    return { x: node.x + sx * halfW, y: node.y + sx * halfW * (dy / dx) };
  }
  // Exits the top/bottom edge.
  const sy = dy > 0 ? 1 : -1;
  return { x: node.x + sy * halfH * (dx / dy), y: node.y + sy * halfH };
}


/**
 * Pick the colour token for an edge based on association semantics.
 *
 * - Hub → grow: standby blue (the standard linkage cue).
 * - Hub → effector OR grow → effector: tracks the effector's state.
 *   - on  → status-normal (green).
 *   - auto + off → status-standby (blue, "armed but quiet").
 *   - manually-off → status-off (grey).
 *
 * Returns the CSS `var(--…)` reference so the consumer can drop it
 * straight into a `stroke` attribute or `color` style.
 *
 * @param {{kind: string}} parent
 * @param {{kind: string, state?: string, mode?: string}} child
 * @returns {string}
 */
export function edgeColorFor(parent, child) {
  if (parent.kind === "hub" && child.kind === "grow") {
    return "var(--color-status-standby, #2dccff)";
  }
  if (child.kind === "effector") {
    if (child.state === "on") return "var(--color-status-normal, #56f000)";
    if (child.mode === "auto") return "var(--color-status-standby, #2dccff)";
    return "var(--color-status-off, #a4abb6)";
  }
  return "var(--color-text-secondary, #b0bec5)";
}


// ─── Renderer ─────────────────────────────────────────────────────────


/**
 * Fall-back card half-size for edge anchoring. Used when the post-
 * mount `getBoundingClientRect()` measurement returns 0 (e.g. the
 * graph host is `display:none` at mount time, or the test runs under
 * JSDOM which never lays out elements). Hub gets a bigger box (more
 * telemetry tiles + sparkline), effectors are smallest.
 *
 * Real production sizes are picked up by `_measureCardSizes` once the
 * wrapper is in the live DOM — that path is preferred whenever the
 * measurement is non-zero so the edge endpoints track the actual
 * rendered card size, not these stale estimates.
 */
function _cardHalfSize(kind) {
  if (kind === "hub") return { w: 240 / 2, h: 130 / 2 };
  if (kind === "effector") return { w: 200 / 2, h: 110 / 2 };
  return { w: 220 / 2, h: 130 / 2 };
}


/**
 * Push an anchor `pad` pixels further outward along the same axis it
 * exited the card on. Lets the visible edge stop `pad` pixels OUTSIDE
 * the card's rounded border so the line doesn't appear to grow out of
 * the card's interior.
 *
 * `anchor` is the on-border point computed by `anchorOn(centre, …)`.
 * The exit axis is whichever of (x, y) differs from the centre — we
 * scale the offset along that axis by `(d + pad) / d` so a hub-to-
 * effector edge that exits the top edge gets pushed up, not sideways.
 *
 * @param {{x: number, y: number}} anchor On-border point.
 * @param {{x: number, y: number}} centre Card centre.
 * @param {number} pad                    Outward offset, px.
 * @returns {{x: number, y: number}}
 */
function _outset(anchor, centre, pad) {
  if (pad === 0) return { x: anchor.x, y: anchor.y };
  const ox = anchor.x - centre.x;
  const oy = anchor.y - centre.y;
  const mag = Math.hypot(ox, oy);
  if (mag === 0) return { x: anchor.x, y: anchor.y };
  // Pure radial outset: push by `pad` along the anchor-from-centre
  // unit vector. Numerically identical to the axis-scaled formulation
  // when the anchor is on a card-edge midpoint, and behaves cleanly
  // near the corners too.
  return {
    x: anchor.x + (ox / mag) * pad,
    y: anchor.y + (oy / mag) * pad,
  };
}


/**
 * Read the real rendered half-size of every `.tp-node` inside
 * `rootEl` and return a `Map<nodeId, {w, h}>`. Used by `finaliseEdges`
 * so the edge anchors track the actual on-screen card size rather
 * than the stale `_cardHalfSize` estimates (which drift each time
 * card content changes — e.g. the effector card lost its admin cog
 * and is now narrower than the 200px estimate).
 *
 * Nodes whose `getBoundingClientRect()` returns 0 (not laid out yet
 * — e.g. a `display:none` parent at mount time, or JSDOM) are omitted
 * from the map and the renderer falls back to `_cardHalfSize` for
 * those. The map keys are the node IDs from `dataset.nodeId`.
 *
 * @param {HTMLElement} rootEl Wrapper containing `.tp-node` children.
 * @returns {Map<string, {w: number, h: number}>}
 */
function _measureCardSizes(rootEl) {
  const sizes = new Map();
  if (!rootEl || typeof rootEl.querySelectorAll !== "function") return sizes;
  for (const el of rootEl.querySelectorAll(".tp-node")) {
    const id = el.dataset && el.dataset.nodeId;
    if (!id) continue;
    if (typeof el.getBoundingClientRect !== "function") continue;
    const rect = el.getBoundingClientRect();
    // Skip zero-size rects — caller falls back to `_cardHalfSize`.
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    sizes.set(id, { w: rect.width / 2, h: rect.height / 2 });
  }
  return sizes;
}


/**
 * Build the SVG `<path>` elements for every parent→child edge and
 * append them into the wrapper's empty `<g class="tp-edges">`. Pulled
 * out of the main render so it can run AFTER `wrapper` is mounted in
 * the live DOM — that's when `getBoundingClientRect()` returns real
 * sizes instead of zeros.
 *
 * @param {HTMLElement} wrapper    The `.tp-graph-inner` element.
 * @param {object} ctx
 * @param {Array} ctx.nodes
 * @param {Object} ctx.positions
 * @param {Document} ctx.doc
 * @param {(rootEl: HTMLElement) => Map<string, {w,h}>} [ctx.measure]
 *   Override for `_measureCardSizes` — exists so tests can stub the
 *   measurement without trying to make JSDOM actually lay out cards.
 */
function _finaliseEdges(wrapper, ctx) {
  const { nodes, positions, doc } = ctx;
  const measureFn = ctx.measure || _measureCardSizes;
  // Edge style — defaults to "bezier" to preserve the historical
  // appearance for callers that don't pass it. Threaded through from
  // renderGraph() so the page boot's tweaks-panel can flip between
  // straight / ortho / bezier without touching graph.mjs internals.
  const style = ctx.edgeStyle || "bezier";
  const edgesG = wrapper.querySelector("g.tp-edges");
  if (!edgesG) return;
  // Clear any previous paths so a re-run (e.g. after a drag) doesn't
  // accumulate stale edges on top of the new ones.
  while (edgesG.firstChild) edgesG.removeChild(edgesG.firstChild);

  const sizes = measureFn(wrapper);
  const halfFor = (node) => {
    const measured = sizes.get(node.id);
    if (measured && measured.w > 0 && measured.h > 0) return measured;
    return _cardHalfSize(node.kind);
  };

  const SVG_NS = "http://www.w3.org/2000/svg";
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  for (const child of nodes) {
    if (!child.parent) continue;
    const parent = byId[child.parent];
    if (!parent) continue;
    const aPos = positions[parent.id];
    const bPos = positions[child.id];
    if (!aPos || !bPos) continue;
    const sizeP = halfFor(parent);
    const sizeC = halfFor(child);
    const aAnc = _outset(
      anchorOn(aPos, bPos, sizeP.w, sizeP.h), aPos, EDGE_OUTSET_PX,
    );
    const bAnc = _outset(
      anchorOn(bPos, aPos, sizeC.w, sizeC.h), bPos, EDGE_OUTSET_PX,
    );
    const colour = edgeColorFor(parent, child);
    const d = edgePath(aAnc, bAnc, style);

    // Three visual states for the rendered edge. The classification is
    // pinned to the same fields edgeColorFor inspects so colour and
    // animation stay in sync:
    //
    //   "flow"   — effector child with state="on" → solid coloured
    //              line PLUS an overlay <path> with animated
    //              stroke-dashoffset so the dashes appear to march
    //              along the path from parent toward child. The legend
    //              row "Edge · on / flowing" maps to this.
    //   "off"    — effector child with state!=on AND mode!=auto (i.e.
    //              manually off, grey from edgeColorFor) → solid line
    //              with reduced opacity + a static dashed stroke. The
    //              legend row "Edge · off" maps to this.
    //   "static" — everything else (hub→grow data link, auto-armed
    //              effector). Plain solid line in its kind colour. No
    //              flow, no muting — these reads as "active link, no
    //              power moving through this hop right now."
    let edgeState = "static";
    if (child.kind === "effector") {
      if (child.state === "on") edgeState = "flow";
      else if (child.mode !== "auto") edgeState = "off";
    }

    const path = doc.createElementNS(SVG_NS, "path");
    path.setAttribute(
      "class",
      edgeState === "off" ? "tp-edge tp-edge-off" : "tp-edge",
    );
    path.setAttribute("d", d);
    path.setAttribute("stroke", colour);
    path.setAttribute("stroke-width", "1.5");
    path.setAttribute("fill", "none");
    edgesG.appendChild(path);

    // Flow overlay: a second path with `.tp-edge-flow` that CSS
    // animates via stroke-dashoffset. Rendered AFTER the base so it
    // sits on top; both paths share the same `d` so the overlay tracks
    // every wiggle of the base when the node is dragged.
    if (edgeState === "flow") {
      const flow = doc.createElementNS(SVG_NS, "path");
      flow.setAttribute("class", "tp-edge-flow");
      flow.setAttribute("d", d);
      flow.setAttribute("stroke", colour);
      flow.setAttribute("fill", "none");
      edgesG.appendChild(flow);
    }
  }
}


/**
 * Render the full graph (edges + node placeholders) into a fresh
 * detached wrapper element. The caller mounts the returned `wrapper`
 * into `#tp-graph-host` then calls `finaliseEdges()` so the edge
 * geometry is computed from the freshly-mounted cards' real sizes
 * (`getBoundingClientRect()` returns zero on a detached element, so
 * the work HAS to wait until after the wrapper is in the live DOM).
 *
 * Returns `{ wrapper, finaliseEdges }`. Existing tests that only
 * cared about the wrapper used to do `const wrap = renderGraph(...)`;
 * they now do `const { wrapper, finaliseEdges } = renderGraph(...)`
 * and call `finaliseEdges()` to populate the edges before asserting.
 *
 * @param {object} args
 * @param {Array} args.nodes        Full topology node list.
 * @param {Object} args.positions   `{id: {x, y}}` world positions.
 * @param {{x: number, y: number, k: number}} args.viewport
 * @param {Document} args.ownerDocument
 * @param {object} [args.handlers]  Optional callbacks for node cards.
 * @param {"straight"|"ortho"|"bezier"} [args.edgeStyle="bezier"]
 *        Edge path style — threaded through to `_finaliseEdges` so the
 *        tweaks panel (Task G) can swap styles without internal knowledge.
 * @returns {{wrapper: HTMLElement, finaliseEdges: (opts?: object) => void}}
 */
export function renderGraph({
  nodes, positions, viewport, ownerDocument, handlers = {},
  edgeStyle = "bezier",
}) {
  const doc = ownerDocument || document;

  const inner = doc.createElement("div");
  inner.className = "tp-graph-inner";
  applyViewport(inner, viewport);

  // ── SVG layer: empty edges group ─────────────────────────────────
  // The actual `<path>` elements get filled in by `finaliseEdges`
  // once the wrapper is mounted — see Pass 2 below.
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "tp-graph-svg");
  // viewBox is centred on the origin so world coords map directly to
  // pixels. The wrapper transform handles pan/zoom.
  svg.setAttribute("xmlns", SVG_NS);
  svg.setAttribute("overflow", "visible");

  const edgesG = doc.createElementNS(SVG_NS, "g");
  edgesG.setAttribute("class", "tp-edges");
  svg.appendChild(edgesG);
  inner.appendChild(svg);

  // ── HTML layer: node placeholder divs ───────────────────────────
  // Phase 5 ships empty divs (or the card content if components are
  // wired via Task 6.7). They sit in absolute world coords; the
  // wrapper transform places them on screen.
  const nodesLayer = doc.createElement("div");
  nodesLayer.className = "tp-nodes-layer";

  // The renderXCard imports are top-level so the renderer can populate
  // each node's content based on its kind. If a card module isn't
  // available yet (Phase 5 ships before 6) the helper returns an
  // empty placeholder and the test still finds .tp-node divs.
  for (const node of nodes) {
    const pos = positions[node.id];
    if (!pos) continue;
    const div = doc.createElement("div");
    div.className = `tp-node tp-node-${node.kind}`;
    div.dataset.nodeId = node.id;
    div.style.left = `${pos.x}px`;
    div.style.top = `${pos.y}px`;
    const cardContent = _renderCardForNode(node, doc, handlers);
    if (cardContent) div.appendChild(cardContent);
    nodesLayer.appendChild(div);
  }
  inner.appendChild(nodesLayer);

  function finaliseEdges(opts = {}) {
    _finaliseEdges(inner, {
      nodes, positions, doc,
      measure: opts.measure,
      // Per-call override wins; otherwise fall back to the style
      // the wrapper was rendered with.
      edgeStyle: opts.edgeStyle || edgeStyle,
    });
  }

  return { wrapper: inner, finaliseEdges };
}


/**
 * Switch on `node.kind` and delegate to the appropriate card renderer.
 * Returns `null` for unknown kinds (Phase 5 ships before the card
 * components land — empty placeholders are fine for the layout tests).
 *
 * Card renderers are passed in via `handlers.cardRenderers`:
 *   { hub, grow, effector }
 * — see page.mjs::boot. Keeping the imports out of this module means
 * the pure-renderer test in test_topology_graph.mjs doesn't have to
 * stub the card modules.
 */
function _renderCardForNode(node, doc, handlers) {
  const cardRenderers = handlers.cardRenderers || {};
  const history = (handlers && handlers.history && handlers.history[node.id]) || {};
  if (node.kind === "hub" && cardRenderers.hub) {
    return cardRenderers.hub(node, history, doc);
  }
  if (node.kind === "grow" && cardRenderers.grow) {
    return cardRenderers.grow(node, history, doc);
  }
  if (node.kind === "effector" && cardRenderers.effector) {
    return cardRenderers.effector(node, doc, {
      onMode: handlers.onMode || (() => {}),
    });
  }
  return null;
}


/**
 * Apply a viewport to the inner wrapper transform. Public helper so
 * the page boot can update pan/zoom without re-rendering every node.
 */
export function applyViewport(wrapInner, viewport) {
  if (!wrapInner) return;
  const vp = viewport || { x: 0, y: 0, k: 1 };
  wrapInner.style.transformOrigin = "0 0";
  wrapInner.style.transform =
    `translate(${vp.x}px, ${vp.y}px) scale(${vp.k})`;
}


// ─── Pan / zoom / drag interaction ───────────────────────────────────


/**
 * Wire pan-on-canvas-drag onto the wrapper element. Mousedown must
 * land on the SVG itself (not a node card) — node-drag has its own
 * handler and we don't want both to fire simultaneously.
 *
 * Less than 2px of total movement is treated as a click and does NOT
 * fire onChange — matches the "drag-vs-click" convention used on the
 * node cards so the operator's empty-canvas click can still deselect
 * later (Phase 8 wiring).
 *
 * @param {object} args
 * @param {HTMLElement} args.wrapEl     Hosts the SVG + node layer.
 * @param {() => {x,y,k}} args.getViewport
 * @param {(vp: {x,y,k}) => void} args.onChange
 */
export function setupPan({ wrapEl, getViewport, onChange }) {
  let dragState = null;
  wrapEl.addEventListener("mousedown", (ev) => {
    // Pan fires on empty-canvas clicks. Nodes own their own drag (via
    // setupNodeDrag) and stop propagation — but the *SVG* sits between
    // the host and the node layer with `pointer-events:none` (so edges
    // don't block clicks), which means SVG never becomes `ev.target`
    // and the previous "target IS the SVG" gate was always false.
    // Correct exclusion: skip when the click landed inside a node card
    // (or inside any interactive element with its own handler); fall
    // through to pan for everything else.
    if (ev.target.closest && ev.target.closest(".tp-node")) return;
    if (ev.button !== 0) return;
    const vp = getViewport();
    dragState = {
      startX: ev.clientX,
      startY: ev.clientY,
      origX: vp.x,
      origY: vp.y,
      origK: vp.k,
      moved: 0,
    };
  });
  const win = wrapEl.ownerDocument.defaultView || globalThis;
  win.addEventListener("mousemove", (ev) => {
    if (!dragState) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    dragState.moved = Math.max(dragState.moved, Math.hypot(dx, dy));
    if (dragState.moved < 2) return;
    onChange({
      x: dragState.origX + dx,
      y: dragState.origY + dy,
      k: dragState.origK,
    });
  });
  win.addEventListener("mouseup", () => {
    dragState = null;
  });
}


// Wheel-zoom step is proportional to |deltaY| with a floor + ceiling.
// History:
//   1. First attempt was `Math.exp(-deltaY * 0.001)` — too sensitive,
//      a single wheel notch (deltaY ~120 on Windows) could blow up
//      the scale 2-3x.
//   2. Replaced with a flat ±5% per event. Solved the runaway zoom
//      but operators reported the wheel still felt "jumpy" — a 5%
//      step accumulates fast across the rapid succession of events
//      that a typical scroll wheel emits.
//   3. Current: linear in |deltaY| with both ends clamped. Trackpads
//      (small deltaY) get a fine, smooth step; mouse wheels (large
//      deltaY) get a more comfortable 2-2.5% step than the old 5%;
//      pathological deltaY values can't blow up the scale because
//      the step is capped.
//
//   step = clamp(|deltaY| * STEP_PER_DELTAY, STEP_MIN, STEP_MAX)
//
// Tuning knobs:
//   STEP_PER_DELTAY = 0.0002  ⇒  deltaY=100 (typical notch) → 2% step
//   STEP_MIN        = 0.002   ⇒  trackpads w/ deltaY~10 → 0.2% step
//   STEP_MAX        = 0.04    ⇒  hard ceiling so a runaway deltaY
//                                 can't ruin the zoom in one event
const WHEEL_STEP_PER_DELTAY = 0.0002;
const WHEEL_STEP_MIN = 0.002;
const WHEEL_STEP_MAX = 0.04;
// Clamp range exported so the topbar +/− buttons (page.mjs) reuse the
// same min/max as the wheel path — single source of truth keeps the
// two zoom entry points in lockstep.
export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 2.5;


/**
 * Compute a new viewport `{x, y, k}` from an existing one by multiplying
 * `vp.k` by `factor` and keeping the world point under `(cx, cy)` (in
 * host-element coords) stationary across the zoom. Shared between the
 * wheel-zoom path (cursor as anchor) and the topbar +/− buttons (canvas
 * centre as anchor) so the "anchor stays put" maths exists in exactly
 * one place.
 *
 * `factor > 1` zooms in, `< 1` zooms out. The resulting `k` is clamped
 * to `[ZOOM_MIN, ZOOM_MAX]`; if the clamp engages the anchor is still
 * preserved relative to the clamped scale (rather than the requested
 * one), which is the obviously-correct behaviour at the extremes.
 *
 * @param {{x: number, y: number, k: number}} vp Current viewport.
 * @param {number} factor Multiplier applied to vp.k.
 * @param {number} cx Anchor X in host-element coords (clientX - rect.left).
 * @param {number} cy Anchor Y in host-element coords (clientY - rect.top).
 * @returns {{x: number, y: number, k: number}} The new viewport.
 */
export function zoomAround(vp, factor, cx, cy) {
  const worldX = (cx - vp.x) / vp.k;
  const worldY = (cy - vp.y) / vp.k;
  let newK = vp.k * factor;
  newK = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, newK));
  return {
    x: cx - worldX * newK,
    y: cy - worldY * newK,
    k: newK,
  };
}


/**
 * Wire wheel-zoom onto the wrapper. Zoom is centred on the cursor's
 * position so the point under the mouse stays put (the "natural" map
 * zoom UX). Clamped to ``[ZOOM_MIN, ZOOM_MAX]`` per the design spec.
 *
 * The step size is proportional to |deltaY|, clamped to a small floor
 * and ceiling — see the WHEEL_STEP_* constants above for the tuning.
 * Trackpads (small deltaY per event) get fine granular control; mouse
 * wheels get a comfortable 2-2.5% step; runaway deltaY can't blow up
 * the zoom in a single event.
 */
export function setupZoom({ wrapEl, getViewport, onChange }) {
  wrapEl.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    const vp = getViewport();
    const rect = wrapEl.getBoundingClientRect();
    const cx = ev.clientX - rect.left;
    const cy = ev.clientY - rect.top;
    // Proportional, clamped step. Sign of deltaY picks direction.
    const rawStep = Math.abs(ev.deltaY) * WHEEL_STEP_PER_DELTAY;
    const step = Math.max(WHEEL_STEP_MIN, Math.min(WHEEL_STEP_MAX, rawStep));
    const factor = ev.deltaY > 0 ? (1 - step) : (1 + step);
    onChange(zoomAround(vp, factor, cx, cy));
  }, { passive: false });
}


/**
 * Wire mousedown-drag onto a single node element. World-space delta is
 * `screen-delta / viewport.k` so the node stays under the cursor while
 * being dragged at any zoom level.
 *
 * Less than 2px movement triggers `onClick(nodeId)` instead of
 * `onChange`. `stopPropagation` on the node's mousedown prevents the
 * wrapping pan handler from firing.
 *
 * After a real drag (≥2px) the mouseup additionally fires
 * `onDragEnd(nodeId, finalPos)` — used by the page boot's debounced
 * bulk-save queue (Phase 11 Task 11.1) so the wire-flushing logic
 * doesn't have to track every onChange tick. Clicks never fire
 * onDragEnd, only onClick.
 *
 * @param {object} args
 * @param {HTMLElement} args.nodeEl
 * @param {string} args.nodeId
 * @param {() => {x, y}} args.getPos
 * @param {() => {x, y, k}} args.getViewport
 * @param {(id: string, pos: {x, y}) => void} args.onChange
 * @param {(id: string) => void} args.onClick
 * @param {(id: string, pos: {x, y}) => void} [args.onDragEnd]
 */
export function setupNodeDrag({
  nodeEl, nodeId, getPos, getViewport,
  onChange, onClick, onDragEnd,
}) {
  let dragState = null;
  nodeEl.addEventListener("mousedown", (ev) => {
    // Don't drag when the mousedown landed on a button inside the
    // card (AUTO/ON/OFF segments). Those handlers stopPropagation
    // themselves but the closest-check is a safety net.
    if (ev.target.closest("button")) return;
    if (ev.button !== 0) return;
    // Block the wrapping pan handler — we own this drag.
    ev.stopPropagation();
    const pos = getPos();
    dragState = {
      startX: ev.clientX,
      startY: ev.clientY,
      origX: pos.x,
      origY: pos.y,
      moved: 0,
      lastPos: { x: pos.x, y: pos.y },
    };
  });
  const doc = nodeEl.ownerDocument;
  const win = doc.defaultView || globalThis;
  win.addEventListener("mousemove", (ev) => {
    if (!dragState) return;
    const dx = ev.clientX - dragState.startX;
    const dy = ev.clientY - dragState.startY;
    dragState.moved = Math.max(dragState.moved, Math.hypot(dx, dy));
    if (dragState.moved < 2) return;
    const vp = getViewport();
    const next = {
      x: dragState.origX + dx / vp.k,
      y: dragState.origY + dy / vp.k,
    };
    dragState.lastPos = next;
    onChange(nodeId, next);
  });
  win.addEventListener("mouseup", () => {
    if (!dragState) return;
    if (dragState.moved < 2) {
      onClick(nodeId);
    } else if (typeof onDragEnd === "function") {
      onDragEnd(nodeId, dragState.lastPos);
    }
    dragState = null;
  });
}
