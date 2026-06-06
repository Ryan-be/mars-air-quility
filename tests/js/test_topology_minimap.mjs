/**
 * Tests for the bottom-right Minimap floating widget (Task F).
 *
 * The minimap is a scaled overview of every node + a viewport-indicator
 * rectangle tracking the main canvas's pan/zoom. Click + drag inside
 * the widget calls `onPan(worldX, worldY)`; the caller (page.mjs) then
 * re-centres the main viewport so that world point ends up at the
 * visible centre.
 *
 * The component exports `renderMinimap({ nodes, positions, viewport,
 * getViewportRect, onPan, ownerDocument })` and the returned root
 * carries two partial-render helpers: `.updateViewport(vp, rect)`
 * and `.updateTopology(nodes, positions)`. These tests assert the
 * DOM shape, the kind-keyed dot classes, the click-to-world projection
 * and that both partial-render helpers actually mutate the SVG.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { renderMinimap } from
  "../../static/js/topology/components/minimap.mjs";


function _newDoc() {
  return new JSDOM(`<!doctype html><html><body></body></html>`)
    .window.document;
}


/** Three-node fixture: hub at origin + grow + effector. */
function _threeNodeFixture() {
  return {
    nodes: [
      { id: "hub", kind: "hub" },
      { id: "grow:1", kind: "grow", parent: "hub" },
      { id: "effector:1", kind: "effector", parent: "hub" },
    ],
    positions: {
      "hub":        { x: 0,   y: 0 },
      "grow:1":     { x: 100, y: 50 },
      "effector:1": { x: -80, y: 60 },
    },
    viewport: { x: 0, y: 0, k: 1 },
  };
}


test("renderMinimap: returns a root .tp-minimap containing an SVG", () => {
  const doc = _newDoc();
  const fixture = _threeNodeFixture();
  const el = renderMinimap({
    ...fixture,
    getViewportRect: () => ({ width: 800, height: 600 }),
    ownerDocument: doc,
  });
  assert.ok(el, "renderMinimap returns something");
  assert.equal(el.nodeType, 1, "result is an element node");
  assert.ok(el.classList.contains("tp-minimap"),
    "root carries the .tp-minimap class");
  const svg = el.querySelector("svg.tp-minimap-svg");
  assert.ok(svg, "root contains the .tp-minimap-svg element");
});


test("renderMinimap: N nodes → N dots", () => {
  const doc = _newDoc();
  const fixture = _threeNodeFixture();
  const el = renderMinimap({
    ...fixture,
    getViewportRect: () => ({ width: 800, height: 600 }),
    ownerDocument: doc,
  });
  const dots = el.querySelectorAll(".tp-minimap-node");
  assert.equal(dots.length, 3,
    `expected 3 node dots, got ${dots.length}`);
});


test("renderMinimap: each dot has the correct kind class", () => {
  const doc = _newDoc();
  const fixture = _threeNodeFixture();
  const el = renderMinimap({
    ...fixture,
    getViewportRect: () => ({ width: 800, height: 600 }),
    ownerDocument: doc,
  });
  const hub = el.querySelectorAll(".tp-minimap-node-hub");
  const grow = el.querySelectorAll(".tp-minimap-node-grow");
  const eff = el.querySelectorAll(".tp-minimap-node-effector");
  assert.equal(hub.length, 1, "one hub dot");
  assert.equal(grow.length, 1, "one grow dot");
  assert.equal(eff.length, 1, "one effector dot");
});


test("renderMinimap: renders a viewport indicator rect", () => {
  const doc = _newDoc();
  const fixture = _threeNodeFixture();
  const el = renderMinimap({
    ...fixture,
    getViewportRect: () => ({ width: 800, height: 600 }),
    ownerDocument: doc,
  });
  const rects = el.querySelectorAll(".tp-minimap-viewport");
  assert.equal(rects.length, 1,
    `expected exactly one viewport indicator rect, got ${rects.length}`);
});


test("renderMinimap: updateViewport moves the indicator rect", () => {
  // Capture the rect's `x` attribute before and after — they must
  // differ when the underlying viewport's translation changes, proving
  // the partial-render helper actually re-projects rather than no-op'ing.
  const doc = _newDoc();
  const fixture = _threeNodeFixture();
  const el = renderMinimap({
    ...fixture,
    getViewportRect: () => ({ width: 800, height: 600 }),
    ownerDocument: doc,
  });
  const rect = el.querySelector(".tp-minimap-viewport");
  const xBefore = rect.getAttribute("x");
  el.updateViewport(
    { k: 2, x: -100, y: -50 },
    { width: 800, height: 600 },
  );
  const xAfter = rect.getAttribute("x");
  assert.notEqual(xAfter, xBefore,
    "viewport rect's x attribute should change after updateViewport");
});


test("renderMinimap: clicking fires onPan with world coordinates", () => {
  // Click roughly at the minimap's centre with viewport.k = 1 — the
  // resulting world point should land near the centre of the world
  // bbox. The exact value depends on padding (WORLD_PAD = 40) so we
  // assert within ±5 world-units of the bbox midpoint.
  const doc = _newDoc();
  const fixture = _threeNodeFixture();
  // Stage the document as the implicit global so the component's
  // `doc.defaultView || globalThis` falls back to a window with
  // addEventListener — JSDOM gives us a real one via the dom.window.
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);
  global.document = dom.window.document;
  global.window = dom.window;
  const fired = [];
  const el = renderMinimap({
    ...fixture,
    getViewportRect: () => ({ width: 800, height: 600 }),
    onPan: (wx, wy) => fired.push({ wx, wy }),
    ownerDocument: dom.window.document,
  });
  // The SVG is detached so its getBoundingClientRect() is zero-sized;
  // the component's _pixelToWorld then treats the SVG as MINIMAP_W ×
  // MINIMAP_H 1:1, mapping clientX/Y of (90, 60) — the widget centre —
  // directly to pixel (90, 60). With three-node bbox spanning roughly
  // x ∈ [-80, 100], y ∈ [0, 60] padded by 40 → world bbox
  // x ∈ [-120, 140] (midpoint 10), y ∈ [-40, 100] (midpoint 30).
  // The centre pixel → centre world point under the fit-to-bbox
  // projection.
  const ev = new dom.window.MouseEvent("mousedown", {
    clientX: 90, clientY: 60, button: 0, bubbles: true,
  });
  el.dispatchEvent(ev);
  assert.equal(fired.length, 1, "onPan fires exactly once on mousedown");
  const { wx, wy } = fired[0];
  // World-bbox midpoint (10, 30) ± 5 — wide enough for the implementation
  // detail of WORLD_PAD without locking us into the exact constant.
  assert.ok(Math.abs(wx - 10) <= 5,
    `worldX expected ~10, got ${wx}`);
  assert.ok(Math.abs(wy - 30) <= 5,
    `worldY expected ~30, got ${wy}`);
});


test("renderMinimap: updateTopology updates the dot count", () => {
  // Start with 3 nodes, call updateTopology with 1, assert 1 dot
  // remains. Also verifies the helper rebuilds the dot layer cleanly
  // (no leftover SVG circles from the previous topology).
  const doc = _newDoc();
  const fixture = _threeNodeFixture();
  const el = renderMinimap({
    ...fixture,
    getViewportRect: () => ({ width: 800, height: 600 }),
    ownerDocument: doc,
  });
  assert.equal(el.querySelectorAll(".tp-minimap-node").length, 3);
  el.updateTopology(
    [{ id: "hub", kind: "hub" }],
    { "hub": { x: 0, y: 0 } },
  );
  const dots = el.querySelectorAll(".tp-minimap-node");
  assert.equal(dots.length, 1,
    `expected 1 dot after updateTopology, got ${dots.length}`);
});


test("renderMinimap: empty positions input still renders the indicator", () => {
  // Zero-node fixture — the component's projection helper falls back
  // to a default bbox so the viewport-indicator path still has
  // somewhere to draw. The widget should mount cleanly with no dots.
  const doc = _newDoc();
  const el = renderMinimap({
    nodes: [], positions: {},
    viewport: { x: 0, y: 0, k: 1 },
    getViewportRect: () => ({ width: 800, height: 600 }),
    ownerDocument: doc,
  });
  assert.equal(el.querySelectorAll(".tp-minimap-node").length, 0,
    "no dots when nodes is empty");
  assert.equal(el.querySelectorAll(".tp-minimap-viewport").length, 1,
    "viewport indicator still present");
});
