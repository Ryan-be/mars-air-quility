/**
 * Tests for the bottom-left Legend floating widget (Task E).
 *
 * The legend explains the three node-kind swatches (Hub / Grow Unit /
 * Effector) plus the two edge states (on, off) and a one-line
 * interaction hint at the bottom. It's purely presentational — takes
 * no live data — so the tests assert the DOM shape rather than any
 * data wiring.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { renderLegend } from
  "../../static/js/topology/components/legend.mjs";


function _newDoc() {
  return new JSDOM(`<!doctype html><html><body></body></html>`)
    .window.document;
}


test("renderLegend: returns a root .tp-legend element", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  assert.ok(el, "renderLegend returns something");
  assert.equal(el.nodeType, 1, "result is an element node");
  assert.ok(el.classList.contains("tp-legend"),
    "root carries the .tp-legend class");
});


test("renderLegend: renders a 'Legend' uppercase header", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const header = el.querySelector(".tp-legend-header");
  assert.ok(header, "header element present");
  // Trim because the renderer is allowed to add incidental whitespace
  // around the cap text in future iterations.
  assert.equal(header.textContent.trim(), "Legend",
    "header reads 'Legend'");
});


test("renderLegend: renders exactly three node-kind rows", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  // Node-kind rows carry one of the three kind swatch classes — the
  // edge-state rows don't, which is how we distinguish them. Match
  // any row whose swatch has a tp-legend-swatch-{kind} variant.
  const kindRows = el.querySelectorAll(
    ".tp-legend-row .tp-legend-swatch-hub, " +
    ".tp-legend-row .tp-legend-swatch-grow, " +
    ".tp-legend-row .tp-legend-swatch-effector",
  );
  assert.equal(kindRows.length, 3,
    `expected 3 node-kind swatches, got ${kindRows.length}`);
});


test("renderLegend: hub row has a .tp-legend-swatch-hub swatch + 'MLSS Hub' label", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const swatch = el.querySelector(".tp-legend-swatch-hub");
  assert.ok(swatch, "hub swatch present");
  // The label sits as a sibling within the same .tp-legend-row.
  const row = swatch.closest(".tp-legend-row");
  assert.ok(row, "hub swatch lives in a .tp-legend-row");
  assert.match(row.textContent, /MLSS Hub/,
    "hub row label reads 'MLSS Hub'");
  // The prototype's "· whole-room" qualifier is intentionally dropped
  // per the multi-hub design note in legend.mjs's file header.
  assert.doesNotMatch(row.textContent, /whole-room/i,
    "hub row drops the prototype's '· whole-room' qualifier");
});


test("renderLegend: grow row has a .tp-legend-swatch-grow swatch + 'Grow Unit' label", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const swatch = el.querySelector(".tp-legend-swatch-grow");
  assert.ok(swatch, "grow swatch present");
  const row = swatch.closest(".tp-legend-row");
  assert.ok(row, "grow swatch lives in a .tp-legend-row");
  assert.match(row.textContent, /Grow Unit/,
    "grow row label reads 'Grow Unit'");
  assert.doesNotMatch(row.textContent, /per-plant/i,
    "grow row drops the prototype's '· per-plant' qualifier");
});


test("renderLegend: effector row has a .tp-legend-swatch-effector swatch + 'Effector' label", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const swatch = el.querySelector(".tp-legend-swatch-effector");
  assert.ok(swatch, "effector swatch present");
  const row = swatch.closest(".tp-legend-row");
  assert.ok(row, "effector swatch lives in a .tp-legend-row");
  assert.match(row.textContent, /Effector/,
    "effector row label reads 'Effector'");
  assert.doesNotMatch(row.textContent, /actuator/i,
    "effector row drops the prototype's '· actuator' qualifier");
});


test("renderLegend: renders exactly two edge-state swatches (on + off)", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const edgeSwatches = el.querySelectorAll(".tp-legend-swatch.is-edge");
  assert.equal(edgeSwatches.length, 2,
    `expected 2 edge-state swatches, got ${edgeSwatches.length}`);
});


test("renderLegend: the 'on' edge swatch has a base .tp-edge AND a flow overlay", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  // The "on" swatch is the .is-edge that does NOT also carry .is-off.
  const onSwatch = el.querySelector(
    ".tp-legend-swatch.is-edge:not(.is-off)",
  );
  assert.ok(onSwatch, "on-edge swatch present");
  // Mini SVG: one base `.tp-edge` path + one `.tp-edge-flow` overlay,
  // mirroring exactly how a live "on" effector edge is rendered. The
  // CSS animation that drives the canvas dashes also runs in the
  // swatch — they're literally the same selectors.
  const svg = onSwatch.querySelector("svg.tp-legend-edge-svg");
  assert.ok(svg, "on-edge swatch contains the mini SVG");
  const basePath = svg.querySelector("path.tp-edge:not(.tp-edge-off)");
  assert.ok(basePath, "swatch has a base .tp-edge path");
  const flowPath = svg.querySelector("path.tp-edge-flow");
  assert.ok(flowPath, "swatch has a .tp-edge-flow overlay path");
  // And its row label reads "on / flowing".
  const row = onSwatch.closest(".tp-legend-row");
  assert.match(row.textContent.toLowerCase(), /on.+flowing/,
    "on-edge row mentions on / flowing");
});


test("renderLegend: the 'off' edge swatch uses .tp-edge.tp-edge-off (no flow overlay)", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const offSwatch = el.querySelector(".tp-legend-swatch.is-edge.is-off");
  assert.ok(offSwatch, "off-edge swatch present");
  const svg = offSwatch.querySelector("svg.tp-legend-edge-svg");
  assert.ok(svg, "off-edge swatch contains the mini SVG");
  const offPath = svg.querySelector("path.tp-edge.tp-edge-off");
  assert.ok(offPath,
    "off-edge swatch has the .tp-edge.tp-edge-off path that mirrors the canvas");
  assert.equal(svg.querySelector("path.tp-edge-flow"), null,
    "off-edge swatch must NOT carry a flow overlay");
  const row = offSwatch.closest(".tp-legend-row");
  assert.match(row.textContent.toLowerCase(), /off/,
    "off-edge row label mentions 'off'");
});


test("renderLegend: renders the 9px monospace hint footer", () => {
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const hint = el.querySelector(".tp-legend-hint");
  assert.ok(hint, "hint footer present");
  // Verbatim copy from the prototype (lines 359 of app.jsx).
  assert.match(hint.textContent, /drag/i,
    "hint mentions 'drag'");
  assert.match(hint.textContent, /wheel/i,
    "hint mentions 'wheel'");
  assert.match(hint.textContent, /click/i,
    "hint mentions 'click'");
});


test("renderLegend: defaults ownerDocument to the global `document` when omitted", () => {
  // The prototype JSX hard-coded document; the vanilla port lets the
  // caller pass a document for testability. When the caller omits it,
  // the renderer should fall back to the global `document` (which is
  // the JSDOM doc in tests, the page doc in production).
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);
  // Stage the JSDOM document as the implicit global — this mirrors
  // how the page boot calls renderLegend with `document` from the
  // running page.
  const prev = global.document;
  global.document = dom.window.document;
  try {
    const el = renderLegend();
    assert.ok(el.classList.contains("tp-legend"),
      "renderLegend() with no opts still returns a .tp-legend");
  } finally {
    if (prev === undefined) {
      delete global.document;
    } else {
      global.document = prev;
    }
  }
});


test("renderLegend: row order is hub → grow → effector → edge-on → edge-off", () => {
  // The prototype's visual sequence is deliberate — the node-kind
  // rows come first (Hub at top, Effector at bottom), then a small
  // gap, then the two edge rows. The CSS spacing rule
  // `.tp-legend-row.is-edge-group` keys off the first edge row
  // having that marker class, so we also verify it lands there.
  const doc = _newDoc();
  const el = renderLegend({ ownerDocument: doc });
  const rows = el.querySelectorAll(".tp-legend-row");
  assert.equal(rows.length, 5, `expected 5 total rows, got ${rows.length}`);
  assert.ok(rows[0].querySelector(".tp-legend-swatch-hub"),
    "row 0 is the hub row");
  assert.ok(rows[1].querySelector(".tp-legend-swatch-grow"),
    "row 1 is the grow row");
  assert.ok(rows[2].querySelector(".tp-legend-swatch-effector"),
    "row 2 is the effector row");
  assert.ok(rows[3].classList.contains("is-edge-group"),
    "row 3 starts the edge group (carries is-edge-group marker)");
  assert.ok(rows[3].querySelector(".tp-legend-swatch.is-edge:not(.is-off)"),
    "row 3 is the edge-on row");
  assert.ok(rows[4].querySelector(".tp-legend-swatch.is-edge.is-off"),
    "row 4 is the edge-off row");
});
