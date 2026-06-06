/**
 * Tests for the Display options panel (Task G + Task H rename).
 *
 * The panel lets the operator change canvas appearance settings —
 * edge style, live feel, card style, density, background, legend +
 * minimap visibility. Persistence + apply-to-canvas live in the page
 * boot (page.mjs::_applyTweaks); the panel itself is pure DOM that
 * fires `onChange(key, value, allTweaks)` on every control click.
 *
 * Task H moved the panel from a floating bottom-right widget into the
 * contents of a topbar dropdown. The open/close UI lives in the
 * topbar now (see test_topology_topbar.mjs) — this file only verifies
 * the panel's own DOM shape, initial-state overrides, and onChange
 * flow. The collapse-button tests from Task G's revision were removed
 * because the panel no longer carries an internal collapse — the
 * topbar's dropdown is the new gate.
 *
 * The CSS class root is `.tp-display-panel` (renamed from `.tp-tweaks`
 * in Task H); selectors below all use the new prefix.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import {
  TWEAK_DEFAULTS, renderDisplayOptionsPanel,
} from "../../static/js/topology/components/tweaks-panel.mjs";


function _newDoc() {
  return new JSDOM(`<!doctype html><html><body></body></html>`)
    .window.document;
}


test("renderDisplayOptionsPanel: returns a .tp-display-panel with header + body", () => {
  const doc = _newDoc();
  const el = renderDisplayOptionsPanel({
    onChange: () => {}, ownerDocument: doc,
  });
  assert.ok(el, "returns something");
  assert.equal(el.nodeType, 1, "result is an element");
  assert.ok(el.classList.contains("tp-display-panel"),
    "root carries the .tp-display-panel class");
  assert.ok(el.querySelector(".tp-display-panel-head"),
    "root contains a .tp-display-panel-head");
  assert.ok(el.querySelector(".tp-display-panel-body"),
    "root contains a .tp-display-panel-body");
  // Title cap reads "Display options" (Task H rename).
  const title = el.querySelector(".tp-display-panel-title");
  assert.ok(title, "title cap present");
  assert.equal(title.textContent.trim(), "Display options",
    "title reads 'Display options'");
});


test("renderDisplayOptionsPanel: renders three sections (Topology, Nodes, Canvas)", () => {
  const doc = _newDoc();
  const el = renderDisplayOptionsPanel({
    onChange: () => {}, ownerDocument: doc,
  });
  const sections = el.querySelectorAll(".tp-display-panel-section");
  assert.equal(sections.length, 3,
    `expected 3 sections, got ${sections.length}`);
  // Order matters — operators expect the topology knobs first.
  assert.equal(sections[0].textContent.trim(), "Topology",
    "section 0 is Topology");
  assert.equal(sections[1].textContent.trim(), "Nodes",
    "section 1 is Nodes");
  assert.equal(sections[2].textContent.trim(), "Canvas",
    "section 2 is Canvas");
});


test("renderDisplayOptionsPanel: renders the right number of control rows (7 settings)", () => {
  // TWEAK_DEFAULTS has 7 keys; each renders as a .tp-display-panel-row
  // inside the body. (Sections are .tp-display-panel-section, NOT rows.)
  const doc = _newDoc();
  const el = renderDisplayOptionsPanel({
    onChange: () => {}, ownerDocument: doc,
  });
  const rows = el.querySelectorAll(".tp-display-panel-row");
  assert.equal(rows.length, 7,
    `expected 7 control rows, got ${rows.length}`);
});


test("renderDisplayOptionsPanel: initial values reflect `initial` overrides on TWEAK_DEFAULTS", () => {
  // Default edgeStyle is "bezier". Override it; the segmented control
  // should mark "straight" as active instead.
  const doc = _newDoc();
  const el = renderDisplayOptionsPanel({
    initial: { edgeStyle: "straight", showLegend: false },
    onChange: () => {},
    ownerDocument: doc,
  });
  const activeEdgeBtns = el.querySelectorAll(
    ".tp-display-panel-seg-btn[data-active='1']",
  );
  // Find the one for edgeStyle (data-value="straight").
  const straightBtn = Array.from(activeEdgeBtns).find(
    (b) => b.dataset.value === "straight",
  );
  assert.ok(straightBtn,
    "edgeStyle override reflected: 'straight' button has data-active='1'");
  // Default edgeStyle "bezier" should NOT be active.
  const bezierBtn = Array.from(el.querySelectorAll(
    ".tp-display-panel-seg-btn[data-value='bezier']",
  ))[0];
  assert.equal(bezierBtn.dataset.active, "0",
    "default edgeStyle 'bezier' is not active when overridden");
  // showLegend toggle off — the Legend toggle's data-on should be "0".
  // We find the Legend toggle by walking the Canvas section's rows.
  const toggles = el.querySelectorAll(".tp-display-panel-toggle-btn");
  // Two toggles: Legend then Minimap. Legend's data-on should be "0".
  assert.equal(toggles[0].dataset.on, "0",
    "showLegend override reflected: Legend toggle data-on='0'");
});


test("renderDisplayOptionsPanel: clicking a segmented option fires onChange + flips data-active", () => {
  const doc = _newDoc();
  const calls = [];
  const el = renderDisplayOptionsPanel({
    onChange: (key, value, all) => calls.push({ key, value, all }),
    ownerDocument: doc,
  });
  // Click the "straight" button under Edge style.
  const straightBtn = el.querySelector(
    ".tp-display-panel-seg-btn[data-value='straight']",
  );
  assert.ok(straightBtn, "edge-style 'straight' button present");
  straightBtn.click();
  // onChange fired with the right key + value + merged dict.
  assert.equal(calls.length, 1, "onChange fired once");
  assert.equal(calls[0].key, "edgeStyle");
  assert.equal(calls[0].value, "straight");
  assert.equal(calls[0].all.edgeStyle, "straight",
    "the all-tweaks dict carries the new edgeStyle");
  // Defaults still in the merged dict.
  assert.equal(calls[0].all.nodeStyle, TWEAK_DEFAULTS.nodeStyle,
    "untouched settings retain their defaults");
  // Local visual state — "straight" lights up, "bezier" goes dark.
  assert.equal(straightBtn.dataset.active, "1",
    "clicked button gains data-active='1'");
  const bezierBtn = el.querySelector(
    ".tp-display-panel-seg-btn[data-value='bezier']",
  );
  assert.equal(bezierBtn.dataset.active, "0",
    "previously-active button loses data-active='1'");
});


test("renderDisplayOptionsPanel: clicking a toggle fires onChange + flips data-on", () => {
  const doc = _newDoc();
  const calls = [];
  const el = renderDisplayOptionsPanel({
    onChange: (key, value, all) => calls.push({ key, value, all }),
    ownerDocument: doc,
  });
  // Default showLegend is true → the Legend toggle starts data-on="1".
  // First toggle is Legend, second is Minimap (Canvas section order).
  const toggles = el.querySelectorAll(".tp-display-panel-toggle-btn");
  assert.equal(toggles.length, 2, "two toggles rendered (Legend, Minimap)");
  const legendToggle = toggles[0];
  assert.equal(legendToggle.dataset.on, "1",
    "Legend toggle starts on (showLegend default true)");
  legendToggle.click();
  // onChange fired with showLegend → false.
  assert.equal(calls.length, 1, "onChange fired once");
  assert.equal(calls[0].key, "showLegend");
  assert.equal(calls[0].value, false);
  assert.equal(legendToggle.dataset.on, "0",
    "Legend toggle flips to data-on='0'");
  // Clicking again flips back.
  legendToggle.click();
  assert.equal(calls.length, 2, "second click fires onChange again");
  assert.equal(calls[1].value, true);
  assert.equal(legendToggle.dataset.on, "1",
    "Legend toggle flips back to data-on='1'");
});


test("renderDisplayOptionsPanel: TWEAK_DEFAULTS exposes the canonical default values", () => {
  // The defaults shape is the contract between this module and the
  // store + boot wiring. Lock it down so a casual rename doesn't
  // silently break loadTweaks() / _applyTweaks(). The TWEAK_DEFAULTS
  // export name + the field keys deliberately survive Task H's
  // user-facing rename to preserve back-compat with persisted settings.
  assert.equal(TWEAK_DEFAULTS.edgeStyle, "bezier");
  assert.equal(TWEAK_DEFAULTS.liveFeel, "medium");
  assert.equal(TWEAK_DEFAULTS.nodeStyle, "outline");
  assert.equal(TWEAK_DEFAULTS.density, "regular");
  assert.equal(TWEAK_DEFAULTS.background, "dots");
  assert.equal(TWEAK_DEFAULTS.showLegend, true);
  assert.equal(TWEAK_DEFAULTS.showMinimap, false);
});


test("renderDisplayOptionsPanel: onChange callback can be omitted without throwing", () => {
  // Defensive — a caller forgetting to wire onChange shouldn't blow
  // up the first interaction. The control state should still flip
  // locally; only the persistence + apply path goes dark.
  const doc = _newDoc();
  const el = renderDisplayOptionsPanel({ ownerDocument: doc });
  const orthoBtn = el.querySelector(
    ".tp-display-panel-seg-btn[data-value='ortho']",
  );
  // Must not throw.
  orthoBtn.click();
  assert.equal(orthoBtn.dataset.active, "1",
    "click still flips local state when onChange is absent");
});
