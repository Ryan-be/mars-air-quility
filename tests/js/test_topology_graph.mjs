/**
 * Tests for the topology graph rendering primitives (Phase 5 Tasks
 * 5.2 + 5.3 + 5.4 + 5.5 + 5.6).
 *
 * The pure maths (`edgePath`, `anchorOn`, `edgeColorFor`) are simple
 * deterministic functions — no DOM needed. The `renderGraph`,
 * `setupPan`, `setupZoom`, and `setupNodeDrag` helpers are exercised
 * under JSDOM the same way Phase 4's boot test does it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  edgePath,
  anchorOn,
  edgeColorFor,
  EDGE_OUTSET_PX,
  BEZIER_PERP_BIAS,
} from "../../static/js/topology/graph.mjs";


test("edgePath: straight produces M…L…", () => {
  const d = edgePath({ x: 0, y: 0 }, { x: 100, y: 0 }, "straight");
  // M and L coordinates appear in the path string with the input values
  // intact (no transforms applied — pure passthrough at this layer).
  assert.match(d, /^M0 0 L100 0$/);
});


test("edgePath: bezier produces M…C…", () => {
  const d = edgePath({ x: 0, y: 0 }, { x: 200, y: 0 }, "bezier");
  // Cubic Bézier emits one "C" command with three control coords.
  assert.match(d, /^M0 0 C/);
});


test("anchorOn: leftward target exits the node's left side", () => {
  // Node centred at origin, 200×100 box (half=100,50). Target is
  // straight left → ray exits left edge, x = -100.
  const anchor = anchorOn({ x: 0, y: 0 }, { x: -100, y: 0 }, 100, 50);
  assert.equal(anchor.x, -100);
});


test("edgeColorFor: hub→on-effector returns the on-state colour token", () => {
  const colour = edgeColorFor(
    { kind: "hub" },
    { kind: "effector", state: "on", mode: "on" },
  );
  // Per plan §5.2 we use the existing --color-status-normal token
  // (green) so the edge tracks the same colour as the on-state pill.
  assert.match(colour, /color-status-normal/);
});


test("edgeColorFor: hub→off-effector returns the off-state colour token", () => {
  const colour = edgeColorFor(
    { kind: "hub" },
    { kind: "effector", state: "off", mode: "off" },
  );
  // Off uses --color-status-off (grey) — same token the bottom-row
  // dot in base.css uses for offline subsystems.
  assert.match(colour, /color-status-off/);
});


test("edgeColorFor: hub→grow uses standby blue", () => {
  const colour = edgeColorFor(
    { kind: "hub" },
    { kind: "grow" },
  );
  // The hub→grow wire is the standard blue from the topology spec.
  assert.match(colour, /color-status-standby/);
});


// ─── Task 5.3 — renderGraph ───────────────────────────────────────────


test("renderGraph: on-state effector gets BOTH a base .tp-edge AND a .tp-edge-flow overlay", async () => {
  // The flow overlay is the visual cue for "edge · on / flowing" in
  // the bottom-left legend — CSS animates its stroke-dashoffset so
  // the dashes march along the path. Same `d` as the base so the
  // overlay tracks the base when the node is dragged.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const nodes = [
    { id: "hub", kind: "hub", sensors: {} },
    {
      id: "effector:on",
      kind: "effector",
      parent: "hub",
      effector_type: "fan",
      mode: "auto",
      state: "on",
    },
  ];
  const positions = { hub: { x: 0, y: 0 }, "effector:on": { x: 0, y: -300 } };
  const { wrapper, finaliseEdges } = renderGraph({
    nodes, positions,
    viewport: { x: 0, y: 0, k: 1 },
    ownerDocument: dom.window.document,
  });
  dom.window.document.body.appendChild(wrapper);
  finaliseEdges();
  const base = wrapper.querySelectorAll("path.tp-edge:not(.tp-edge-off)");
  const flow = wrapper.querySelectorAll("path.tp-edge-flow");
  assert.equal(base.length, 1, "expected one base .tp-edge path");
  assert.equal(flow.length, 1, "expected one .tp-edge-flow overlay path");
  // Both paths share the same `d` so the overlay tracks the base.
  assert.equal(base[0].getAttribute("d"), flow[0].getAttribute("d"),
    "base and flow paths must share the same d so they stay aligned");
});


test("renderGraph: manually-off effector gets a .tp-edge.tp-edge-off (no flow overlay)", async () => {
  // Manual off — mode is not auto AND state is not on — renders the
  // base path with the .tp-edge-off class. CSS dims opacity + adds a
  // static dashed pattern so the edge reads as "disconnected". Matches
  // the "edge · off" row in the bottom-left legend.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const nodes = [
    { id: "hub", kind: "hub", sensors: {} },
    {
      id: "effector:off",
      kind: "effector",
      parent: "hub",
      effector_type: "fan",
      mode: "off",
      state: "off",
    },
  ];
  const positions = { hub: { x: 0, y: 0 }, "effector:off": { x: 0, y: -300 } };
  const { wrapper, finaliseEdges } = renderGraph({
    nodes, positions,
    viewport: { x: 0, y: 0, k: 1 },
    ownerDocument: dom.window.document,
  });
  dom.window.document.body.appendChild(wrapper);
  finaliseEdges();
  const offEdge = wrapper.querySelector("path.tp-edge.tp-edge-off");
  assert.ok(offEdge, "expected one .tp-edge.tp-edge-off path");
  const flow = wrapper.querySelectorAll("path.tp-edge-flow");
  assert.equal(flow.length, 0,
    "off-state edge must NOT render a flow overlay");
});


test("renderGraph: auto-armed effector (mode=auto, state=off) renders a plain static edge", async () => {
  // The "armed but quiet" middle state — auto rules are loaded but
  // the effector isn't on right now. Plain solid line in the standby
  // colour, no flow, no muting. Confirms the off-state styling is
  // only applied to MANUALLY off effectors, not auto-armed ones.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const nodes = [
    { id: "hub", kind: "hub", sensors: {} },
    {
      id: "effector:armed",
      kind: "effector",
      parent: "hub",
      effector_type: "fan",
      mode: "auto",
      state: "off",
    },
  ];
  const positions = {
    hub: { x: 0, y: 0 },
    "effector:armed": { x: 0, y: -300 },
  };
  const { wrapper, finaliseEdges } = renderGraph({
    nodes, positions,
    viewport: { x: 0, y: 0, k: 1 },
    ownerDocument: dom.window.document,
  });
  dom.window.document.body.appendChild(wrapper);
  finaliseEdges();
  const base = wrapper.querySelectorAll("path.tp-edge");
  assert.equal(base.length, 1, "expected exactly one edge path");
  assert.ok(!base[0].classList.contains("tp-edge-off"),
    "auto-armed edge must NOT carry the .tp-edge-off class");
  const flow = wrapper.querySelectorAll("path.tp-edge-flow");
  assert.equal(flow.length, 0,
    "auto-armed edge must NOT render a flow overlay");
});


test("renderGraph: a hub + one effector produces exactly one tp-edge path", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const nodes = [
    { id: "hub", kind: "hub", label: "MLSS Hub", sensors: {} },
    {
      id: "effector:1",
      kind: "effector",
      parent: "hub",
      label: "Room fan",
      effector_type: "fan",
      mode: "auto",
      current_state: "off",
    },
  ];
  const positions = {
    hub: { x: 0, y: 0 },
    "effector:1": { x: 0, y: -320 },
  };
  const { wrapper, finaliseEdges } = renderGraph({
    nodes,
    positions,
    viewport: { x: 0, y: 0, k: 1 },
    ownerDocument: dom.window.document,
  });
  // Pre-mount the wrapper isn't strictly required for this assertion
  // (the renderer fills `<g class="tp-edges">` synchronously from
  // `finaliseEdges`), but matching the production order keeps the
  // test honest about how `page.mjs` actually drives the API.
  dom.window.document.body.appendChild(wrapper);
  finaliseEdges();
  const edges = wrapper.querySelectorAll("path.tp-edge");
  assert.equal(edges.length, 1, "expected exactly 1 edge path");
  // Wrapper should hold exactly one tp-edges group + one tp-nodes-layer.
  assert.equal(wrapper.querySelectorAll("g.tp-edges").length, 1,
    "wrapper should hold exactly one tp-edges group");
  assert.equal(wrapper.querySelectorAll(".tp-nodes-layer").length, 1,
    "wrapper should hold exactly one tp-nodes-layer");
  // The node layer should also exist with two placeholder divs.
  const nodeDivs = wrapper.querySelectorAll(".tp-node");
  assert.equal(nodeDivs.length, 2, "expected 2 node divs (hub + effector)");
});


test("renderGraph: applies viewport via inner transform", async () => {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const { wrapper } = renderGraph({
    nodes: [{ id: "hub", kind: "hub", sensors: {} }],
    positions: { hub: { x: 0, y: 0 } },
    viewport: { x: 100, y: 200, k: 0.5 },
    ownerDocument: dom.window.document,
  });
  // renderGraph returns the .tp-graph-inner element directly — the
  // caller is responsible for mounting it inside the host. The
  // transform sits on the returned element itself.
  assert.ok(wrapper.classList.contains("tp-graph-inner"),
    "returned element should be the .tp-graph-inner wrapper");
  assert.match(wrapper.style.transform, /translate\(100px,\s*200px\)/);
  assert.match(wrapper.style.transform, /scale\(0\.5\)/);
});


// ─── Task 5.4 — setupPan ───────────────────────────────────────────────


test("setupPan: mousedown→move→up on the SVG fires onChange with delta", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap"><svg class="tp-graph-svg"></svg></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupPan } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  let viewport = { x: 0, y: 0, k: 1 };
  const calls = [];
  setupPan({
    wrapEl,
    getViewport: () => viewport,
    onChange: (vp) => {
      viewport = vp;
      calls.push(vp);
    },
  });
  // Dispatch mousedown on the SVG (panning target).
  const svg = wrapEl.querySelector("svg.tp-graph-svg");
  svg.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 50, clientY: 50, button: 0,
  }));
  // Move 30px right + 20px down — well over the 2px click threshold.
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 80, clientY: 70,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 80, clientY: 70,
  }));
  assert.ok(calls.length >= 1, "onChange should fire at least once");
  const last = calls[calls.length - 1];
  // Pan delta should be added to the starting viewport — so the new
  // viewport.x ends near +30, y near +20.
  assert.equal(last.x, 30);
  assert.equal(last.y, 20);
});


test("setupPan: regression — pan works on empty canvas even though SVG is pointer-events:none", async () => {
  // Production CSS sets `.tp-graph-svg { pointer-events: none }` so
  // edges don't block clicks on the cards underneath. That means the
  // SVG never becomes the mousedown target — events land on the inner
  // wrapper or the host instead. The original setupPan gate was
  // `if (target IS svg) only` and was therefore always false on the
  // live page; the operator saw zoom work fine but pan silently
  // refused. The fix: skip ONLY when the click is on a `.tp-node`;
  // every other empty-canvas target initiates a pan.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap">
       <div class="tp-graph-inner">
         <svg class="tp-graph-svg"></svg>
         <div class="tp-nodes-layer">
           <div class="tp-node" data-node-id="hub"></div>
         </div>
       </div>
     </div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupPan } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  let viewport = { x: 0, y: 0, k: 1 };
  const calls = [];
  setupPan({
    wrapEl,
    getViewport: () => viewport,
    onChange: (vp) => { viewport = vp; calls.push(vp); },
  });
  // Production scenario: mousedown lands on .tp-graph-inner (NOT the
  // SVG) because the SVG is pointer-events:none. Pre-fix this was
  // ignored; post-fix the pan fires because the target isn't a node.
  const inner = wrapEl.querySelector(".tp-graph-inner");
  inner.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 50, clientY: 50, button: 0,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 110, clientY: 90,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 110, clientY: 90,
  }));
  assert.ok(calls.length >= 1,
    "pan must fire on empty-canvas mousedown even when SVG is pointer-events:none");
  assert.equal(calls[calls.length - 1].x, 60);
  assert.equal(calls[calls.length - 1].y, 40);
});


test("setupPan: regression — mousedown on a .tp-node does NOT trigger pan", async () => {
  // The flip side of the fix above: the new gate excludes clicks
  // inside a .tp-node so node-drag owns those events without the pan
  // handler also engaging. Tests both that node-drag stays the
  // exclusive owner of node interaction AND that pan won't fire
  // when the operator means to drag a card.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap">
       <div class="tp-graph-inner">
         <svg class="tp-graph-svg"></svg>
         <div class="tp-nodes-layer">
           <div class="tp-node" data-node-id="hub">
             <div class="tp-card tp-card-hub">hub content</div>
           </div>
         </div>
       </div>
     </div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupPan } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  const calls = [];
  setupPan({
    wrapEl,
    getViewport: () => ({ x: 0, y: 0, k: 1 }),
    onChange: (vp) => calls.push(vp),
  });
  // Click inside a node (the card content) — pan must NOT fire.
  const cardContent = wrapEl.querySelector(".tp-card-hub");
  cardContent.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 50, clientY: 50, button: 0,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 120, clientY: 100,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 120, clientY: 100,
  }));
  assert.equal(calls.length, 0,
    "pan must NOT fire when mousedown is inside a .tp-node — node-drag owns it");
});


test("setupPan: <2px movement is treated as a click (no onChange)", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap"><svg class="tp-graph-svg"></svg></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupPan } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  const calls = [];
  setupPan({
    wrapEl,
    getViewport: () => ({ x: 0, y: 0, k: 1 }),
    onChange: (vp) => calls.push(vp),
  });
  const svg = wrapEl.querySelector("svg.tp-graph-svg");
  svg.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 50, clientY: 50, button: 0,
  }));
  // Move 1px — treated as click, no onChange.
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 51, clientY: 50,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 51, clientY: 50,
  }));
  assert.equal(calls.length, 0, "click-not-drag should fire NO onChange");
});


// ─── Task 5.5 — setupZoom ──────────────────────────────────────────────


test("setupZoom: a wheel notch with deltaY=100 produces a 2% step", async () => {
  // Operator-feedback iteration #3: the previous constant 5% per
  // event still felt jumpy because scroll wheels emit a quick
  // succession of events that compounded. Step is now proportional
  // to |deltaY| with a [0.2%, 4%] clamp range — a typical mouse-wheel
  // notch (deltaY=100) lands at 2%. See WHEEL_STEP_* constants in
  // graph.mjs.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap" style="width: 800px; height: 600px;">` +
    `<svg class="tp-graph-svg"></svg></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupZoom } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  let viewport = { x: 0, y: 0, k: 1 };
  setupZoom({
    wrapEl,
    getViewport: () => viewport,
    onChange: (vp) => { viewport = vp; },
  });
  // One zoom-OUT notch with deltaY=100: step = 100 * 0.0002 = 0.02
  // → factor 0.98 → k = 1.0 * 0.98 = 0.98.
  wrapEl.dispatchEvent(new dom.window.WheelEvent("wheel", {
    bubbles: true, cancelable: true,
    deltaY: 100, clientX: 0, clientY: 0,
  }));
  assert.ok(
    Math.abs(viewport.k - 0.98) < 1e-9,
    `single zoom-out notch should produce k=0.98, got ${viewport.k}`,
  );
  // Reset, then one zoom-IN notch: k = 1.0 * 1.02 = 1.02.
  viewport = { x: 0, y: 0, k: 1 };
  wrapEl.dispatchEvent(new dom.window.WheelEvent("wheel", {
    bubbles: true, cancelable: true,
    deltaY: -100, clientX: 0, clientY: 0,
  }));
  assert.ok(
    Math.abs(viewport.k - 1.02) < 1e-9,
    `single zoom-in notch should produce k=1.02, got ${viewport.k}`,
  );
});


test("setupZoom: step scales with |deltaY| within the [0.2%, 4%] clamp", async () => {
  // Small deltaY (trackpad scroll) hits the floor (0.2%); large
  // deltaY (fast wheel spin) hits the ceiling (4%); mid-range
  // values scale linearly. Three single events drive the
  // assertions — independent fresh viewports each time.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap" style="width: 800px; height: 600px;">` +
    `<svg class="tp-graph-svg"></svg></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupZoom } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  let viewport = { x: 0, y: 0, k: 1 };
  setupZoom({
    wrapEl, getViewport: () => viewport,
    onChange: (vp) => { viewport = vp; },
  });
  // Floor case: deltaY=1 would be a 0.0002 step but the floor lifts
  // it to 0.002 → factor 0.998 → k = 0.998.
  wrapEl.dispatchEvent(new dom.window.WheelEvent("wheel", {
    bubbles: true, cancelable: true,
    deltaY: 1, clientX: 0, clientY: 0,
  }));
  assert.ok(
    Math.abs(viewport.k - 0.998) < 1e-9,
    `floor: deltaY=1 should produce k=0.998, got ${viewport.k}`,
  );
  // Mid case: deltaY=100 → step 0.02 → k = 1 * 0.98 = 0.98.
  viewport = { x: 0, y: 0, k: 1 };
  wrapEl.dispatchEvent(new dom.window.WheelEvent("wheel", {
    bubbles: true, cancelable: true,
    deltaY: 100, clientX: 0, clientY: 0,
  }));
  assert.ok(
    Math.abs(viewport.k - 0.98) < 1e-9,
    `mid: deltaY=100 should produce k=0.98, got ${viewport.k}`,
  );
  // Ceiling case: deltaY=5000 would be step 1.0 but the ceiling
  // clamps to 0.04 → factor 0.96 → k = 0.96.
  viewport = { x: 0, y: 0, k: 1 };
  wrapEl.dispatchEvent(new dom.window.WheelEvent("wheel", {
    bubbles: true, cancelable: true,
    deltaY: 5000, clientX: 0, clientY: 0,
  }));
  assert.ok(
    Math.abs(viewport.k - 0.96) < 1e-9,
    `ceiling: deltaY=5000 should clamp to k=0.96, got ${viewport.k}`,
  );
});


test("setupZoom: many wheel-down events clamp k at 0.3", async () => {
  // 60 notches at 0.98× each = ~0.297 which would clamp to 0.3; the
  // test fires 100 to make sure we're well past the clamp threshold.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap" style="width: 800px; height: 600px;">` +
    `<svg class="tp-graph-svg"></svg></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupZoom } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  let viewport = { x: 400, y: 300, k: 1 };
  setupZoom({
    wrapEl,
    getViewport: () => viewport,
    onChange: (vp) => { viewport = vp; },
  });
  for (let i = 0; i < 100; i++) {
    wrapEl.dispatchEvent(new dom.window.WheelEvent("wheel", {
      bubbles: true, cancelable: true,
      deltaY: 100, clientX: 400, clientY: 300,
    }));
  }
  assert.ok(
    viewport.k >= 0.299 && viewport.k <= 0.301,
    `expected k clamped to 0.3, got ${viewport.k}`,
  );
});


test("setupZoom: many wheel-up events clamp k at 2.5", async () => {
  // 47 notches at 1.02× each ≈ 2.527 which would clamp to 2.5; the
  // test fires 100 to make sure we're well past the clamp threshold.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div id="wrap" style="width: 800px; height: 600px;">` +
    `<svg class="tp-graph-svg"></svg></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupZoom } = await import("../../static/js/topology/graph.mjs");
  const wrapEl = dom.window.document.getElementById("wrap");
  let viewport = { x: 400, y: 300, k: 1 };
  setupZoom({
    wrapEl,
    getViewport: () => viewport,
    onChange: (vp) => { viewport = vp; },
  });
  for (let i = 0; i < 100; i++) {
    wrapEl.dispatchEvent(new dom.window.WheelEvent("wheel", {
      bubbles: true, cancelable: true,
      deltaY: -100, clientX: 400, clientY: 300,
    }));
  }
  assert.ok(
    viewport.k >= 2.499 && viewport.k <= 2.501,
    `expected k clamped to 2.5, got ${viewport.k}`,
  );
});


// ─── Task 5.6 — setupNodeDrag ─────────────────────────────────────────


test("setupNodeDrag: dragging updates position by delta/viewport.k", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div class="tp-node" id="node" data-node-id="grow:1"></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupNodeDrag } = await import("../../static/js/topology/graph.mjs");
  const nodeEl = dom.window.document.getElementById("node");
  const startPos = { x: 100, y: 200 };
  let updatedPos = null;
  setupNodeDrag({
    nodeEl,
    nodeId: "grow:1",
    getPos: () => startPos,
    getViewport: () => ({ x: 0, y: 0, k: 2 }), // k=2 → delta halved
    onChange: (id, pos) => { updatedPos = pos; },
    onClick: () => {},
  });
  nodeEl.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 0, clientY: 0, button: 0,
  }));
  // Move 40px right, 20px down. With viewport.k=2 the world delta is
  // (20, 10) — half the screen delta.
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 40, clientY: 20,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 40, clientY: 20,
  }));
  assert.ok(updatedPos, "onChange should have fired");
  assert.equal(updatedPos.x, 120, "x should be 100 + 40/2 = 120");
  assert.equal(updatedPos.y, 210, "y should be 200 + 20/2 = 210");
});


test("setupNodeDrag: onDragEnd fires with final position after drag (Phase 11 Task 11.1)", async () => {
  // After a real drag (≥2px), the mouseup must invoke onDragEnd with
  // the same final (x, y) the last onChange saw. The page boot uses
  // this hook to push the drop into the debounced bulk-save queue.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div class="tp-node" id="node" data-node-id="grow:1"></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupNodeDrag } = await import("../../static/js/topology/graph.mjs");
  const nodeEl = dom.window.document.getElementById("node");
  let endPayload = null;
  setupNodeDrag({
    nodeEl,
    nodeId: "grow:1",
    getPos: () => ({ x: 100, y: 200 }),
    getViewport: () => ({ x: 0, y: 0, k: 1 }),
    onChange: () => {},
    onClick: () => {},
    onDragEnd: (id, pos) => { endPayload = { id, pos }; },
  });
  nodeEl.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 0, clientY: 0, button: 0,
  }));
  // Move enough to clear the click threshold.
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 30, clientY: 40,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 30, clientY: 40,
  }));
  assert.ok(endPayload, "onDragEnd should fire after the mouseup");
  assert.equal(endPayload.id, "grow:1");
  assert.equal(endPayload.pos.x, 130);
  assert.equal(endPayload.pos.y, 240);
});


test("setupNodeDrag: onDragEnd does NOT fire on click (<2px move)", async () => {
  // The plan's debounced bulk-save should only see drag-ends, not
  // every click on a node. A click delivers onClick, not onDragEnd.
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div class="tp-node" id="node" data-node-id="grow:1"></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupNodeDrag } = await import("../../static/js/topology/graph.mjs");
  const nodeEl = dom.window.document.getElementById("node");
  let endCalls = 0;
  setupNodeDrag({
    nodeEl,
    nodeId: "grow:1",
    getPos: () => ({ x: 0, y: 0 }),
    getViewport: () => ({ x: 0, y: 0, k: 1 }),
    onChange: () => {},
    onClick: () => {},
    onDragEnd: () => { endCalls += 1; },
  });
  nodeEl.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 50, clientY: 50, button: 0,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 51, clientY: 50,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 51, clientY: 50,
  }));
  assert.equal(endCalls, 0, "onDragEnd should not fire on click");
});


test("setupNodeDrag: <2px movement triggers onClick(nodeId) instead of onChange", async () => {
  const dom = new JSDOM(
    "<!doctype html><html><body>" +
    `<div class="tp-node" id="node" data-node-id="grow:1"></div>` +
    "</body></html>",
  );
  global.window = dom.window;
  global.document = dom.window.document;
  const { setupNodeDrag } = await import("../../static/js/topology/graph.mjs");
  const nodeEl = dom.window.document.getElementById("node");
  let clickedId = null;
  let changeCalls = 0;
  setupNodeDrag({
    nodeEl,
    nodeId: "grow:1",
    getPos: () => ({ x: 0, y: 0 }),
    getViewport: () => ({ x: 0, y: 0, k: 1 }),
    onChange: () => { changeCalls += 1; },
    onClick: (id) => { clickedId = id; },
  });
  nodeEl.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, clientX: 50, clientY: 50, button: 0,
  }));
  // 1px move — under the 2px click threshold.
  dom.window.dispatchEvent(new dom.window.MouseEvent("mousemove", {
    bubbles: true, clientX: 51, clientY: 50,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, clientX: 51, clientY: 50,
  }));
  assert.equal(clickedId, "grow:1", "onClick should fire with nodeId");
  assert.equal(changeCalls, 0, "onChange should NOT fire on click");
});


// ─── Task C — edge routing fixes ──────────────────────────────────────


function _firstMoveTo(d) {
  // Parse the initial `M<x> <y>` command from an SVG path `d` string.
  const m = (d || "").match(/^M(-?[\d.]+)\s+(-?[\d.]+)/);
  if (!m) return null;
  return { x: Number(m[1]), y: Number(m[2]) };
}


function _firstCubicControls(d) {
  // Parse the cubic Bézier control points from `M<sx> <sy> C<c1x> <c1y> <c2x> <c2y> <ex> <ey>`.
  const m = (d || "").match(
    /^M(-?[\d.]+)\s+(-?[\d.]+)\s+C(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/,
  );
  if (!m) return null;
  return {
    start: { x: Number(m[1]), y: Number(m[2]) },
    c1: { x: Number(m[3]), y: Number(m[4]) },
    c2: { x: Number(m[5]), y: Number(m[6]) },
    end: { x: Number(m[7]), y: Number(m[8]) },
  };
}


test("edge path stops EDGE_OUTSET_PX outside the source card edge", async () => {
  // Source node centred at (0,0) with measured size 200×100 — half-W
  // is 100. Target sits 500px to the right at (500, 0). anchorOn picks
  // the right edge so the on-border anchor is x=100; the renderer
  // pushes it `EDGE_OUTSET_PX` further out so the visible stroke
  // starts at x = 100 + EDGE_OUTSET_PX. EDGE_OUTSET_PX is the canonical
  // gap constant — the test pulls it from the module rather than
  // hard-coding 6 so a future tweak doesn't silently desync.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const nodes = [
    { id: "hub", kind: "hub", label: "Hub", sensors: {} },
    {
      id: "effector:1", kind: "effector", parent: "hub",
      label: "Fan", effector_type: "fan", mode: "auto", current_state: "off",
    },
  ];
  const positions = {
    hub: { x: 0, y: 0 },
    "effector:1": { x: 500, y: 0 },
  };
  const { wrapper, finaliseEdges } = renderGraph({
    nodes, positions,
    viewport: { x: 0, y: 0, k: 1 },
    ownerDocument: dom.window.document,
  });
  dom.window.document.body.appendChild(wrapper);
  // Stub the measurement so the test doesn't depend on JSDOM layout
  // (which always reports zeros). Hub gets the canonical 200×100; the
  // effector size doesn't matter for this assertion.
  finaliseEdges({
    measure: () => new Map([
      ["hub", { w: 100, h: 50 }],
      ["effector:1", { w: 100, h: 50 }],
    ]),
  });
  const path = wrapper.querySelector("path.tp-edge");
  assert.ok(path, "expected an edge path after finaliseEdges");
  const start = _firstMoveTo(path.getAttribute("d"));
  assert.ok(start, "edge path's M command parses");
  // Expected start: half-W + EDGE_OUTSET_PX = 100 + 6 = 106 (or
  // whatever the constant is). y stays on the centre line so y=0.
  assert.ok(
    Math.abs(start.x - (100 + EDGE_OUTSET_PX)) < 1e-6,
    `expected start.x = 100 + EDGE_OUTSET_PX = ${100 + EDGE_OUTSET_PX}, got ${start.x}`,
  );
  assert.ok(Math.abs(start.y) < 1e-6, `expected start.y ≈ 0, got ${start.y}`);
});


test("bezier handles bow along edge direction for vertical edges", () => {
  // For a vertical-dominated edge the handles must project mostly
  // along the edge (in Y) with only a small perpendicular bias —
  // otherwise the curve "curls out to the side" (user-reported bug).
  // Reasonable assertion: the handle's distance-from-midpoint is
  // bigger in Y than in X, i.e. the bow is along the cable not across
  // it.
  const a = { x: 0, y: 0 };
  const b = { x: 0, y: 500 };
  const d = edgePath(a, b, "bezier");
  const ctrls = _firstCubicControls(d);
  assert.ok(ctrls, "bezier path parses into 4 cubic-Bézier points");
  const midX = (a.x + b.x) / 2;
  const midY = (a.y + b.y) / 2;
  // Both handles must bow along the edge (Y) not across it (X).
  for (const h of [ctrls.c1, ctrls.c2]) {
    assert.ok(
      Math.abs(h.x - midX) < Math.abs(h.y - midY),
      `vertical edge handle should bow along Y, got handle=(${h.x},${h.y}) mid=(${midX},${midY})`,
    );
  }
  // Spot-check the perpendicular bias formula: with len=500 the
  // handle magnitude is min(160, max(40, 200)) = 160. c1.y should be
  // `BEZIER_PERP_BIAS * 160 = 56` (uy=1). Use a generous epsilon so a
  // future micro-tweak to the bias only fails the explicit
  // assertion below, not this one.
  assert.ok(
    Math.abs(ctrls.c1.y - 160 * BEZIER_PERP_BIAS) < 1e-6,
    `c1.y should equal handle*BEZIER_PERP_BIAS = ${160 * BEZIER_PERP_BIAS}, got ${ctrls.c1.y}`,
  );
});


test("bezier handles for horizontal edges keep the old horizontal shape", () => {
  // Regression check: the direction-aware formula must collapse to
  // the previous behaviour for a purely-horizontal edge. With uy=0
  // the perpendicular bias term zeroes out and c1.y === a.y (and
  // c2.y === b.y). This matches the visual we shipped today, so
  // operators shouldn't see ANY change to horizontal cables.
  const a = { x: 0, y: 100 };
  const b = { x: 400, y: 100 };
  const ctrls = _firstCubicControls(edgePath(a, b, "bezier"));
  assert.ok(ctrls);
  assert.equal(ctrls.c1.y, a.y, "horizontal-edge c1.y stays on the a-y line");
  assert.equal(ctrls.c2.y, b.y, "horizontal-edge c2.y stays on the b-y line");
});


test("measured card sizes override the kind fallback", async () => {
  // The renderer used to read card sizes from a hardcoded
  // `_cardHalfSize(kind)` table — those estimates fell out of sync
  // with the real cards (the effector card got smaller after the
  // admin cog was removed, so edges now land *inside* the card).
  // Fix: after the wrapper is mounted, `_measureCardSizes()` reads
  // each card's real `getBoundingClientRect()` and the renderer
  // uses those over the kind fallback.
  //
  // This test stubs `measure` to return a LARGER size for the hub
  // than the kind fallback and asserts the resulting edge starts
  // further from the hub centre. If the renderer were ignoring the
  // measurement we'd see the fallback distance instead.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const nodes = [
    { id: "hub", kind: "hub", label: "Hub", sensors: {} },
    {
      id: "effector:1", kind: "effector", parent: "hub",
      label: "Fan", effector_type: "fan", mode: "auto", current_state: "off",
    },
  ];
  const positions = {
    hub: { x: 0, y: 0 },
    "effector:1": { x: 800, y: 0 },
  };
  // The kind fallback for hub is half-W = 240/2 = 120. The stub
  // returns half-W = 200 — substantially larger so the assertion is
  // robust against off-by-one rounding inside `anchorOn`.
  const { wrapper, finaliseEdges } = renderGraph({
    nodes, positions,
    viewport: { x: 0, y: 0, k: 1 },
    ownerDocument: dom.window.document,
  });
  dom.window.document.body.appendChild(wrapper);
  finaliseEdges({
    measure: () => new Map([
      ["hub",         { w: 200, h: 100 }],   // larger than 120 fallback
      ["effector:1",  { w: 100, h: 50 }],
    ]),
  });
  const measuredStart = _firstMoveTo(
    wrapper.querySelector("path.tp-edge").getAttribute("d"),
  );
  // Now re-run with NO measurement — falls back to the kind table.
  finaliseEdges({ measure: () => new Map() });
  const fallbackStart = _firstMoveTo(
    wrapper.querySelector("path.tp-edge").getAttribute("d"),
  );
  assert.ok(measuredStart && fallbackStart);
  // Edge runs to the right, so a bigger hub half-W pushes the start
  // anchor further right (larger x).
  assert.ok(
    measuredStart.x > fallbackStart.x,
    `measured-size start (${measuredStart.x}) should be > fallback start (${fallbackStart.x})`,
  );
  // Sanity-check the numbers: measured = 200 + 6 = 206; fallback =
  // 120 + 6 = 126.
  assert.ok(
    Math.abs(measuredStart.x - (200 + EDGE_OUTSET_PX)) < 1e-6,
    `measured start.x ≈ 200 + EDGE_OUTSET_PX, got ${measuredStart.x}`,
  );
  assert.ok(
    Math.abs(fallbackStart.x - (120 + EDGE_OUTSET_PX)) < 1e-6,
    `fallback start.x ≈ 120 + EDGE_OUTSET_PX, got ${fallbackStart.x}`,
  );
});


test("renderGraph returns { wrapper, finaliseEdges } that builds edges only after call", async () => {
  // The two-pass approach: Pass 1 returns the wrapper with an EMPTY
  // `<g class="tp-edges">` placeholder; Pass 2 (finaliseEdges) is
  // what actually populates the path elements. This test confirms
  // the contract page.mjs::mountGraph depends on.
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  const { renderGraph } = await import("../../static/js/topology/graph.mjs");
  const { wrapper, finaliseEdges } = renderGraph({
    nodes: [
      { id: "hub", kind: "hub", sensors: {} },
      {
        id: "effector:1", kind: "effector", parent: "hub",
        mode: "auto", current_state: "off",
      },
    ],
    positions: {
      hub: { x: 0, y: 0 },
      "effector:1": { x: 200, y: 0 },
    },
    viewport: { x: 0, y: 0, k: 1 },
    ownerDocument: dom.window.document,
  });
  // Pass 1: nodes are present but the edges group is empty.
  assert.equal(wrapper.querySelectorAll(".tp-node").length, 2);
  assert.equal(wrapper.querySelectorAll("path.tp-edge").length, 0,
    "edges should be empty until finaliseEdges() runs");
  // Pass 2: edges materialise.
  dom.window.document.body.appendChild(wrapper);
  finaliseEdges();
  assert.equal(wrapper.querySelectorAll("path.tp-edge").length, 1,
    "expected 1 edge after finaliseEdges()");
});
