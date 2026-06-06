/**
 * Bottom-right Minimap floating widget (Task F).
 *
 * Vanilla-JS port of the React prototype's <Minimap> at
 * `docs/assets/effector-map-handoff/app.jsx` lines 467-end. The widget
 * is a small floating panel anchored to the bottom-right of the
 * `.tp-graph` host. It paints a scaled-down overview of the whole
 * topology — every node as a kind-coloured dot, faint edges between
 * connected nodes, and a translucent rectangle indicating which slice
 * of the world the main canvas is currently displaying. Click or drag
 * inside the minimap re-pans the main viewport to centre on that world
 * coordinate; zoom level is preserved.
 *
 * ─── Bounds + scale-fit constants ──────────────────────────────────
 *
 * The minimap fits the world bounding box (min/max of every persisted
 * position) inside `MINIMAP_W × MINIMAP_H` pixels. The bbox is padded
 * by `WORLD_PAD` world units on every side so dots don't sit on the
 * widget's edge. `scale = min(W / worldW, H / worldH)` preserves the
 * aspect ratio of the world rather than stretching one axis — picking
 * `min` (not `max`) means the world is fully contained, with letter-
 * boxing if necessary, instead of overflowing the widget.
 *
 * ─── Edge-colour choice ────────────────────────────────────────────
 *
 * The minimap is structural overview, not full colour fidelity, so the
 * edges use a constant `var(--color-text-secondary)` line via the
 * `.tp-minimap-edge` CSS rule. Re-using `edgeColorFor()` from graph.mjs
 * would give us per-effector accent colours but at minimap scale (1-2px
 * strokes, 180×120 viewport) the per-edge colour shifts read as noise
 * rather than information — operators care about overall structure.
 *
 * ─── Partial-render API ────────────────────────────────────────────
 *
 * Following the same pattern the topbar zoom widget introduced in
 * Task D, the returned root exposes:
 *
 *   - `updateViewport(viewport, rect)` — redraw only the indicator
 *     rectangle. Called on every wheel-zoom tick + pan onChange so
 *     the indicator tracks the main canvas without churning the dots.
 *
 *   - `updateTopology(nodes, positions)` — redraw the dots + edges
 *     when an SSE topology event lands. Recomputes the bbox so an
 *     added/removed node still fits inside the widget.
 *
 * ─── World-coord projection ────────────────────────────────────────
 *
 * Click + drag handlers convert the click's pixel coords (relative to
 * the minimap's SVG) back into world coords via the inverse of the
 * fit-to-bbox projection, then call `onPan(worldX, worldY)`. The boot
 * orchestrator (page.mjs) turns that world point into a viewport
 * `(x, y)` such that the world point ends up at the visible centre.
 */


// ─── Geometry constants ──────────────────────────────────────────────

/** Minimap inner SVG width in CSS pixels. */
const MINIMAP_W = 180;
/** Minimap inner SVG height in CSS pixels. */
const MINIMAP_H = 120;
/** World-units of padding on every side of the projected bbox. */
const WORLD_PAD = 40;

/** Node-dot radius (CSS px) per kind. Hub is largest to read as "central". */
const DOT_R_HUB = 3.5;
const DOT_R_GROW = 3;
const DOT_R_EFFECTOR = 2.5;


/**
 * Compute the fit-to-box projection for a set of world positions.
 *
 * Returns `{ minX, minY, scale, ox, oy }` such that
 *
 *     pixelX = ox + (worldX - minX) * scale
 *     pixelY = oy + (worldY - minY) * scale
 *
 * gives the minimap-relative pixel coords; the inverse is
 *
 *     worldX = (pixelX - ox) / scale + minX
 *     worldY = (pixelY - oy) / scale + minY
 *
 * @param {Object<string, {x:number,y:number}>} positions
 * @returns {{minX:number,minY:number,scale:number,ox:number,oy:number}}
 */
function _computeProjection(positions) {
  const xs = Object.values(positions).map((p) => p.x);
  const ys = Object.values(positions).map((p) => p.y);
  // Degenerate input — zero nodes. Project around the origin so the
  // viewport-indicator path still has somewhere to draw.
  if (xs.length === 0) {
    return { minX: -100, minY: -100, scale: 1, ox: 0, oy: 0 };
  }
  const minX = Math.min(...xs) - WORLD_PAD;
  const maxX = Math.max(...xs) + WORLD_PAD;
  const minY = Math.min(...ys) - WORLD_PAD;
  const maxY = Math.max(...ys) + WORLD_PAD;
  const worldW = Math.max(1, maxX - minX);
  const worldH = Math.max(1, maxY - minY);
  // `min` (not `max`) preserves aspect ratio and ensures the entire
  // world fits inside W×H — narrow letter-boxing on whichever axis is
  // the limiting factor.
  const scale = Math.min(MINIMAP_W / worldW, MINIMAP_H / worldH);
  // Centre the projected bbox inside the widget.
  const ox = (MINIMAP_W - worldW * scale) / 2;
  const oy = (MINIMAP_H - worldH * scale) / 2;
  return { minX, minY, scale, ox, oy };
}


/**
 * CSS class for a node's minimap dot, keyed by node kind. Matches the
 * three swatch tokens the legend uses.
 *
 * @param {string} kind  "hub" | "grow" | "effector"
 * @returns {string}
 */
function _dotClass(kind) {
  if (kind === "hub") return "tp-minimap-node tp-minimap-node-hub";
  if (kind === "grow") return "tp-minimap-node tp-minimap-node-grow";
  return "tp-minimap-node tp-minimap-node-effector";
}


/**
 * Pick a dot radius for the given node kind. Hub is largest so it reads
 * as the central anchor; effectors are smallest so a fan farm doesn't
 * speckle the widget.
 *
 * @param {string} kind
 * @returns {number}
 */
function _dotRadius(kind) {
  if (kind === "hub") return DOT_R_HUB;
  if (kind === "grow") return DOT_R_GROW;
  return DOT_R_EFFECTOR;
}


/**
 * Render the floating Minimap widget.
 *
 * @param {object} opts
 * @param {Array<{id:string, kind:string, parent?:string}>} opts.nodes
 * @param {Object<string, {x:number,y:number}>} opts.positions
 * @param {{x:number,y:number,k:number}} opts.viewport
 * @param {() => {width:number,height:number}} opts.getViewportRect
 *        Returns the rendered canvas window size in pixels — the boot
 *        orchestrator owns the host element and measures it via
 *        getBoundingClientRect, so the minimap stays a pure component.
 * @param {(worldX:number, worldY:number) => void} opts.onPan
 *        Fired with click/drag world coords; the caller re-centres the
 *        main viewport so that world point ends up at the visible centre.
 * @param {Document} [opts.ownerDocument=document]
 * @returns {HTMLDivElement} The root `.tp-minimap` element with two
 *          partial-render helpers: `.updateViewport(viewport, rect)` and
 *          `.updateTopology(nodes, positions)`.
 */
export function renderMinimap({
  nodes, positions, viewport, getViewportRect, onPan, ownerDocument,
} = {}) {
  const doc = ownerDocument || document;
  // SVG namespace — required for createElementNS so the elements
  // actually render as SVG (createElement would yield HTML elements
  // that browsers don't treat as svg children).
  const SVG_NS = "http://www.w3.org/2000/svg";

  const root = doc.createElement("div");
  root.className = "tp-minimap";
  // Mounted-state held in closure so update helpers can rebuild the
  // dots + edges without recomputing the root chrome.
  let _nodes = Array.isArray(nodes) ? nodes : [];
  let _positions = positions || {};
  let _proj = _computeProjection(_positions);

  const svg = doc.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "tp-minimap-svg");
  svg.setAttribute("width", String(MINIMAP_W));
  svg.setAttribute("height", String(MINIMAP_H));
  svg.setAttribute("viewBox", `0 0 ${MINIMAP_W} ${MINIMAP_H}`);
  root.appendChild(svg);

  // Edge layer below the dots so the dots paint over the lines.
  const edgeLayer = doc.createElementNS(SVG_NS, "g");
  edgeLayer.setAttribute("class", "tp-minimap-edges");
  svg.appendChild(edgeLayer);

  const dotLayer = doc.createElementNS(SVG_NS, "g");
  dotLayer.setAttribute("class", "tp-minimap-nodes");
  svg.appendChild(dotLayer);

  // Viewport indicator is the topmost SVG element — it floats over the
  // dots so the operator's eye reads it as the "current focus" overlay.
  const viewportRect = doc.createElementNS(SVG_NS, "rect");
  viewportRect.setAttribute("class", "tp-minimap-viewport");
  svg.appendChild(viewportRect);

  // ─── Layer renderers ────────────────────────────────────────────

  function _renderEdges() {
    while (edgeLayer.firstChild) edgeLayer.removeChild(edgeLayer.firstChild);
    const byId = Object.fromEntries(_nodes.map((n) => [n.id, n]));
    for (const node of _nodes) {
      if (!node.parent) continue;
      const parent = byId[node.parent];
      if (!parent) continue;
      const pp = _positions[parent.id];
      const cp = _positions[node.id];
      if (!pp || !cp) continue;
      const line = doc.createElementNS(SVG_NS, "line");
      line.setAttribute("class", "tp-minimap-edge");
      line.setAttribute("x1", String(_proj.ox + (pp.x - _proj.minX) * _proj.scale));
      line.setAttribute("y1", String(_proj.oy + (pp.y - _proj.minY) * _proj.scale));
      line.setAttribute("x2", String(_proj.ox + (cp.x - _proj.minX) * _proj.scale));
      line.setAttribute("y2", String(_proj.oy + (cp.y - _proj.minY) * _proj.scale));
      edgeLayer.appendChild(line);
    }
  }

  function _renderDots() {
    while (dotLayer.firstChild) dotLayer.removeChild(dotLayer.firstChild);
    for (const node of _nodes) {
      const pos = _positions[node.id];
      if (!pos) continue;
      const dot = doc.createElementNS(SVG_NS, "circle");
      dot.setAttribute("class", _dotClass(node.kind));
      dot.setAttribute("cx", String(_proj.ox + (pos.x - _proj.minX) * _proj.scale));
      dot.setAttribute("cy", String(_proj.oy + (pos.y - _proj.minY) * _proj.scale));
      dot.setAttribute("r", String(_dotRadius(node.kind)));
      dot.setAttribute("data-node-id", node.id);
      dotLayer.appendChild(dot);
    }
  }

  function _renderViewport(vp, rect) {
    // Visible world rect = canvas window size / zoom factor. The
    // canvas's top-left in world coords is (-vp.x/vp.k, -vp.y/vp.k)
    // because applyViewport translates by (vp.x, vp.y) then scales
    // by vp.k.
    const k = (vp && vp.k) || 1;
    const visW = (rect && rect.width ? rect.width : MINIMAP_W) / k;
    const visH = (rect && rect.height ? rect.height : MINIMAP_H) / k;
    const visX = -((vp && vp.x) || 0) / k;
    const visY = -((vp && vp.y) || 0) / k;
    viewportRect.setAttribute(
      "x", String(_proj.ox + (visX - _proj.minX) * _proj.scale),
    );
    viewportRect.setAttribute(
      "y", String(_proj.oy + (visY - _proj.minY) * _proj.scale),
    );
    viewportRect.setAttribute("width", String(Math.max(0, visW * _proj.scale)));
    viewportRect.setAttribute("height", String(Math.max(0, visH * _proj.scale)));
  }

  // ─── Click + drag → onPan ───────────────────────────────────────

  /**
   * Convert a click's pixel coords (relative to the minimap SVG) back
   * to world coordinates. The SVG's CSS box matches its viewBox 1:1,
   * so getBoundingClientRect() gives us the screen→SVG conversion
   * factor that we then invert through the fit-to-bbox projection.
   */
  function _pixelToWorld(clientX, clientY) {
    const svgRect = svg.getBoundingClientRect();
    // Detached / JSDOM rect can be zero-sized. Treat zero-size as
    // "use SVG viewBox 1:1" so unit tests can verify the math under
    // the no-layout case.
    const w = svgRect.width || MINIMAP_W;
    const h = svgRect.height || MINIMAP_H;
    const pixelX = ((clientX - svgRect.left) / w) * MINIMAP_W;
    const pixelY = ((clientY - svgRect.top) / h) * MINIMAP_H;
    const worldX = (pixelX - _proj.ox) / _proj.scale + _proj.minX;
    const worldY = (pixelY - _proj.oy) / _proj.scale + _proj.minY;
    return { worldX, worldY };
  }

  let _dragging = false;
  function _firePan(ev) {
    if (typeof onPan !== "function") return;
    const { worldX, worldY } = _pixelToWorld(ev.clientX, ev.clientY);
    onPan(worldX, worldY);
  }

  // pointerdown ignites a drag + fires the initial pan; mousedown is
  // wired alongside for browsers / JSDOM that don't synthesise pointer
  // events. pointer-events:auto on the root (CSS) ensures the host's
  // pan handler doesn't also fire — the root's own handlers stopPropagation.
  root.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    _dragging = true;
    _firePan(ev);
  });
  const win = doc.defaultView || globalThis;
  win.addEventListener("mousemove", (ev) => {
    if (!_dragging) return;
    _firePan(ev);
  });
  win.addEventListener("mouseup", () => {
    _dragging = false;
  });

  // ─── Initial paint ─────────────────────────────────────────────

  _renderEdges();
  _renderDots();
  _renderViewport(viewport || { x: 0, y: 0, k: 1 },
    (typeof getViewportRect === "function" ? getViewportRect() : null));

  // ─── Partial-render helpers ─────────────────────────────────────

  root.updateViewport = (vp, rect) => {
    _renderViewport(vp || { x: 0, y: 0, k: 1 }, rect);
  };

  root.updateTopology = (newNodes, newPositions) => {
    _nodes = Array.isArray(newNodes) ? newNodes : [];
    _positions = newPositions || {};
    _proj = _computeProjection(_positions);
    _renderEdges();
    _renderDots();
    // Re-project the viewport indicator against the new bbox so it
    // doesn't jump off-screen if the world bounds shifted.
    const lastVp = root._lastViewport || (viewport || { x: 0, y: 0, k: 1 });
    const lastRect = root._lastRect
      || (typeof getViewportRect === "function" ? getViewportRect() : null);
    _renderViewport(lastVp, lastRect);
  };

  // Stash the most recent viewport/rect so an updateTopology() call
  // can keep the indicator in sync without the caller having to also
  // re-issue an updateViewport.
  const originalUpdateViewport = root.updateViewport;
  root.updateViewport = (vp, rect) => {
    root._lastViewport = vp;
    root._lastRect = rect;
    originalUpdateViewport(vp, rect);
  };

  return root;
}
