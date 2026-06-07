/**
 * Tests for the topology side panel (Phase 8).
 *
 * The side panel is the slide-out config surface anchored to the right
 * edge of the /controls viewport. Clicking a node in the graph opens
 * the panel populated with the selected node's configuration. The panel
 * switches its rendered content on `node.kind` (hub / grow / effector).
 *
 * Task 8.1 covers the open/close mechanics + the close × button.
 * Tasks 8.2-8.5 cover the per-node-kind sections (asserted below in
 * separate test() blocks once those tasks land).
 *
 * The panel host (#tp-sidepanel-host) is already in the page scaffold —
 * `renderSidePanel({...})` returns a fresh <aside class="tp-sidepanel">
 * element which the page boot mounts (replaces children of the host)
 * on each selection change.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { renderSidePanel } from
  "../../static/js/topology/components/side-panel.mjs";
import { boot } from "../../static/js/topology/page.mjs";


function _newDom() {
  return new JSDOM(`<!doctype html><html><body data-role="admin"></body></html>`);
}


const sampleEffector = {
  id: "effector:7",
  kind: "effector",
  parent: "hub",
  label: "Room fan",
  effector_type: "fan",
  mode: "auto",
  current_state: "off",
  is_enabled: 1,
};


const sampleHub = {
  id: "hub",
  kind: "hub",
  label: "MLSS Hub",
  sub: "central coordinator",
  sensors: { temp: 22.5, rh: 55, co2: 700 },
  notes: "Whole-room sensors. Coordinates room-level effectors.",
};


const sampleGrow = {
  id: "grow:1",
  kind: "grow",
  parent: "hub",
  label: "Grow #1",
  plant_type: "tomato",
  phase: "vegetative",
  medium: "soil",
  sensors: {
    soil_moisture: 60,
    soil_temp_c: 21,
    air_temp_c: 22,
    air_humidity_pct: 55,
  },
};


// ─── Task 8.1 — open/close + selected-node state ───────────────────────


test("side panel: with node=null returns aside.tp-sidepanel.hidden", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: null, allNodes: [], doc: dom.window.document,
    isAdmin: false, callbacks: {},
  });
  assert.equal(el.tagName, "ASIDE");
  assert.ok(el.classList.contains("tp-sidepanel"),
    "panel always has .tp-sidepanel class");
  assert.ok(el.classList.contains("hidden"),
    "panel is hidden when no node is selected");
});


test("side panel: with a node returns aside.tp-sidepanel (visible)", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  assert.equal(el.tagName, "ASIDE");
  assert.ok(el.classList.contains("tp-sidepanel"));
  assert.ok(!el.classList.contains("hidden"),
    "panel is visible when a node is selected");
});


test("side panel: close × button fires onClose() callback", () => {
  const dom = _newDom();
  let closeCalls = 0;
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true,
    callbacks: { onClose: () => { closeCalls += 1; } },
  });
  const closeBtn = el.querySelector("[data-testid='tp-sidepanel-close']");
  assert.ok(closeBtn, "close × button is present");
  closeBtn.dispatchEvent(
    new dom.window.MouseEvent("click", { bubbles: true }),
  );
  assert.equal(closeCalls, 1, "onClose fires once per click");
});


test("side panel: header shows the node label", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  assert.match(el.textContent, /Room fan/,
    "panel header surfaces the selected node's label");
});


// ─── Task 8.1 wiring — boot mounts side panel into #tp-sidepanel-host ──


function _bootDom(role = "admin") {
  const dom = new JSDOM(
    `<!doctype html><html><body data-role="${role}">
      <section class="tp-app" id="tp-app" data-role="${role}">
        <header id="tp-topbar-host"></header>
        <div    id="tp-graph-host"></div>
        <footer id="tp-statusbar-host"></footer>
        <aside  id="tp-sidepanel-host" class="hidden"></aside>
      </section>
    </body></html>`,
  );
  global.document = dom.window.document;
  global.window = dom.window;
  global.EventSource = class { constructor() {} addEventListener() {} close() {} };
  return dom;
}


function _mockFetch(payload) {
  return async () => ({
    ok: true, status: 200,
    async json() { return payload; },
  });
}


test("boot: initial mount leaves the panel host hidden (no node selected)", async () => {
  // Visibility contract: the HOST itself carries the `hidden` class
  // (CSS rule `.tp-sidepanel:not(.hidden)` on the host is what makes
  // the panel visible — not a class on a child). When no node is
  // selected, mountSidePanel() empties the host and re-adds `hidden`.
  // Pre-fix the host stayed hidden FOREVER because no code path ever
  // stripped the class — broken in production even though the inner
  // aside (which the old test inspected) had the right classes.
  const dom = _bootDom();
  await boot({ fetchFn: _mockFetch({
    hub: { id: "hub", kind: "hub", label: "MLSS Hub", sensors: {} },
    grows: [], effectors: [], layout: {},
  }) });
  const host = dom.window.document.getElementById("tp-sidepanel-host");
  assert.ok(host.classList.contains("hidden"),
    "host carries 'hidden' class when nothing is selected");
});


test("boot: clicking a node opens the side panel populated with that node", async () => {
  const dom = _bootDom();
  await boot({ fetchFn: _mockFetch({
    hub: { id: "hub", kind: "hub", label: "MLSS Hub", sensors: {} },
    grows: [],
    effectors: [{
      id: "effector:7", kind: "effector", parent: "hub",
      label: "Room fan", effector_type: "fan",
      mode: "auto", current_state: "off", is_enabled: 1,
    }],
    layout: {},
  }) });
  const doc = dom.window.document;
  // The .tp-node wrapper for the effector — clicking simulates the
  // < 2px movement heuristic in setupNodeDrag by issuing mousedown +
  // mouseup with no mousemove in between.
  const nodeEl = doc.querySelector(".tp-node[data-node-id='effector:7']");
  assert.ok(nodeEl, "effector node mounted in the graph");
  nodeEl.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, button: 0, clientX: 0, clientY: 0,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, button: 0, clientX: 0, clientY: 0,
  }));
  // Panel host now contains a visible panel for the clicked node.
  const aside = doc.querySelector("#tp-sidepanel-host aside.tp-sidepanel");
  assert.ok(aside, "panel mounted");
  assert.ok(!aside.classList.contains("hidden"),
    "panel is visible after click");
  assert.equal(aside.dataset.nodeId, "effector:7",
    "panel tracks the selected node's id");
});


// ─── Task 8.2 — Effector panel: Mode + Power + Hardware ─────────────────


test("effector panel: renders the Mode / Power / Hardware sections", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  // Each section has a heading; we assert presence rather than exact
  // copy so the test is robust to wording polish.
  const headings = Array.from(el.querySelectorAll(".tp-sect-h"))
    .map((h) => h.textContent.trim().toLowerCase());
  assert.ok(headings.some((h) => h === "mode"),
    `expected a "Mode" section heading, got ${JSON.stringify(headings)}`);
  assert.ok(headings.some((h) => h === "power"),
    `expected a "Power" section heading, got ${JSON.stringify(headings)}`);
  assert.ok(headings.some((h) => h === "hardware"),
    `expected a "Hardware" section heading, got ${JSON.stringify(headings)}`);
});


test("effector panel: Mode bar has AUTO/ON/OFF buttons matching current mode", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  // Reuses the same .tp-modebar from the on-card mode-bar so styling
  // stays in lockstep across the card + the panel.
  const bar = el.querySelector(".tp-modebar");
  assert.ok(bar, "panel contains a .tp-modebar");
  const auto = bar.querySelector("[data-mode='auto']");
  const on   = bar.querySelector("[data-mode='on']");
  const off  = bar.querySelector("[data-mode='off']");
  assert.ok(auto && on && off, "all three mode buttons present");
  // sampleEffector.mode === "auto"
  assert.equal(auto.getAttribute("aria-pressed"), "true");
  assert.equal(on.getAttribute("aria-pressed"), "false");
});


test("effector panel: clicking a Mode button fires onModeChange(id, mode)", () => {
  const dom = _newDom();
  const calls = [];
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true,
    callbacks: { onModeChange: (id, m) => calls.push([id, m]) },
  });
  el.querySelector(".tp-modebar [data-mode='on']")
    .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(calls, [["effector:7", "on"]]);
});


test("effector panel: Power section contains a slider input (range)", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  // The slider lives inside the Power section. AstroUX <rux-slider>
  // upgrades from a vanilla <input type=range> for JSDOM compatibility.
  const slider = el.querySelector(".tp-sidepanel-body input[type='range'], rux-slider");
  assert.ok(slider, "Power section contains a range slider element");
});


test("effector panel: Hardware section surfaces effector_type, kasa_host, protocol", () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    kasa_host: "192.0.2.10",
    protocol: "kasa",
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  // The Hardware kv-grid surfaces type / host / protocol.
  const txt = el.textContent;
  assert.match(txt, /fan/i, "shows effector_type");
  assert.match(txt, /192\.0\.2\.10/, "shows kasa_host");
  assert.match(txt, /kasa/i, "shows protocol");
});


// ─── Belongs-to chip — read-only display of the connected parent ───────


test("effector panel: Belongs-to chip renders ONLY the connected parent", () => {
  const dom = _newDom();
  const grow1 = { ...sampleGrow };
  const grow2 = { ...sampleGrow, id: "grow:2", label: "Grow #2" };
  // Effector is parented to the hub — the chip must surface "Hub" with
  // a single hub-coloured swatch, never the grow candidates.
  const el = renderSidePanel({
    node: sampleEffector,
    allNodes: [sampleHub, grow1, grow2, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const chip = el.querySelector(".tp-belongs-chip");
  assert.ok(chip, "panel contains a .tp-belongs-chip block");
  // Exactly one swatch in the Belongs-to section — no candidate list.
  const swatches = chip.querySelectorAll(".tp-target-swatch");
  assert.equal(swatches.length, 1,
    `chip renders one swatch, got ${swatches.length}`);
  assert.ok(swatches[0].classList.contains("tp-target-swatch-hub"),
    "swatch carries the hub-kind class");
  // The connected parent's label appears; the unconnected grow names
  // must not (the picker used to surface them, the chip must not).
  assert.match(chip.textContent, /Hub/, "shows the connected parent label");
  assert.doesNotMatch(chip.textContent, /Grow #2/,
    "does NOT render any other candidates");
});


test("effector panel: Belongs-to chip shows the parent grow's label", () => {
  const dom = _newDom();
  // Effector parented to a grow unit — the chip resolves the grow's
  // display label from allNodes and uses the grow-coloured swatch.
  const grow1 = { ...sampleGrow };
  const eff = { ...sampleEffector, parent: "grow:1" };
  const el = renderSidePanel({
    node: eff, allNodes: [sampleHub, grow1, eff],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const chip = el.querySelector(".tp-belongs-chip");
  const swatch = chip.querySelector(".tp-target-swatch");
  assert.ok(swatch.classList.contains("tp-target-swatch-grow"),
    "swatch carries the grow-kind class");
  assert.match(chip.textContent, /Grow #1/,
    "surfaces the grow's display label");
});


test("effector panel: Belongs-to chip renders 'Unassigned' when parent is null", () => {
  const dom = _newDom();
  const orphan = { ...sampleEffector, parent: null };
  const el = renderSidePanel({
    node: orphan, allNodes: [sampleHub, orphan],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const chip = el.querySelector(".tp-belongs-chip");
  assert.ok(chip, "chip still renders for an orphan effector");
  assert.ok(chip.classList.contains("tp-belongs-chip-unassigned"),
    "chip carries the muted-state class");
  assert.match(chip.textContent, /Unassigned/,
    "shows the 'Unassigned' fallback label");
  // Still exactly one swatch (now a neutral, kind-less one) — the chip
  // never expands into a candidate list.
  const swatches = chip.querySelectorAll(".tp-target-swatch");
  assert.equal(swatches.length, 1,
    `unassigned chip still has one swatch, got ${swatches.length}`);
});


// ─── Task 8.4 — Schedule grid placeholder ───────────────────────────────


test("effector panel: schedule renders a 24-cell hour grid", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const cells = el.querySelectorAll(".tp-sched-cell");
  assert.equal(cells.length, 24,
    `expected 24 schedule cells, got ${cells.length}`);
});


test("effector panel: schedule includes a 'coming in v2' marker", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const marker = el.querySelector(".tp-coming-v2");
  assert.ok(marker, "v2-coming marker text is present");
  assert.match(marker.textContent.toLowerCase(), /v2/,
    "marker mentions v2");
});


// ─── Task 8.5 — Grow panel ──────────────────────────────────────────────


test("grow panel: renders Plant / Live sensors / Linked effectors sections", () => {
  const dom = _newDom();
  const eff = {
    ...sampleEffector, id: "effector:7", parent: "grow:1",
    label: "Heat pad", effector_type: "heat_pad",
  };
  const el = renderSidePanel({
    node: sampleGrow, allNodes: [sampleHub, sampleGrow, eff],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const headings = Array.from(el.querySelectorAll(".tp-sect-h"))
    .map((h) => h.textContent.trim().toLowerCase());
  assert.ok(headings.includes("plant"), "Plant section heading");
  assert.ok(headings.includes("live sensors"), "Live sensors section heading");
  assert.ok(headings.includes("linked effectors"), "Linked effectors section heading");
});


test("grow panel: Plant block surfaces plant_type / phase / medium", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleGrow, allNodes: [sampleHub, sampleGrow],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const txt = el.textContent;
  assert.match(txt, /tomato/i, "shows plant_type");
  assert.match(txt, /vegetative/i, "shows phase");
  assert.match(txt, /soil/i, "shows medium");
});


test("grow panel: Live sensors block shows the 4 telemetry tiles", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleGrow, allNodes: [sampleHub, sampleGrow],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const txt = el.textContent;
  // The Live sensors kv-grid lists every field from sensors:
  //   soil_moisture, soil_temp_c, air_temp_c, air_humidity_pct
  assert.match(txt, /60/, "shows soil_moisture value");
  assert.match(txt, /21/, "shows soil_temp_c value");
  assert.match(txt, /22/, "shows air_temp_c value");
  assert.match(txt, /55/, "shows air_humidity_pct value");
});


test("grow panel: Linked effectors lists effectors with parent === grow:<id>", () => {
  const dom = _newDom();
  const eff1 = {
    ...sampleEffector, id: "effector:7", parent: "grow:1",
    label: "Heat pad", effector_type: "heat_pad",
  };
  const eff2 = {
    ...sampleEffector, id: "effector:8", parent: "grow:1",
    label: "Light A", effector_type: "light_supplementary",
  };
  const eff3 = {
    // Different parent — should NOT appear.
    ...sampleEffector, id: "effector:9", parent: "hub",
    label: "Room fan", effector_type: "fan",
  };
  const el = renderSidePanel({
    node: sampleGrow, allNodes: [sampleHub, sampleGrow, eff1, eff2, eff3],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const linked = el.querySelector(".tp-linked-effectors");
  assert.ok(linked, "linked effectors block present");
  const txt = linked.textContent;
  assert.match(txt, /Heat pad/);
  assert.match(txt, /Light A/);
  assert.ok(!/Room fan/.test(txt),
    "effectors parented to hub should NOT appear in this grow's list");
});


test("grow panel: includes 'View full grow page' button linking to /grow/<id>", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleGrow, allNodes: [sampleHub, sampleGrow],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const link = el.querySelector("a[href='/grow/1'], a.tp-view-grow-link");
  assert.ok(link, "panel includes a link to the per-unit grow page");
  assert.equal(link.getAttribute("href"), "/grow/1");
  assert.match(link.textContent.toLowerCase(), /grow|view/,
    "link wording references the grow page");
});


// ─── Task 8.5 — Hub panel ───────────────────────────────────────────────


test("hub panel: renders Room sensors / Coordination / Subsystems sections", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleHub, allNodes: [sampleHub, sampleGrow, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const headings = Array.from(el.querySelectorAll(".tp-sect-h"))
    .map((h) => h.textContent.trim().toLowerCase());
  assert.ok(headings.includes("room sensors"));
  assert.ok(headings.some((h) => h.startsWith("coordination")),
    "Coordination section heading present");
  assert.ok(headings.includes("subsystems"));
});


test("hub panel: Room sensors block shows temp / RH / CO2", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleHub, allNodes: [sampleHub, sampleGrow, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const txt = el.textContent;
  assert.match(txt, /22\.5/, "shows temp value");
  assert.match(txt, /55/, "shows rh value");
  assert.match(txt, /700/, "shows co2 value");
});


test("hub panel: Coordination block shows node.notes copy", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleHub, allNodes: [sampleHub, sampleGrow, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  assert.match(el.textContent, /Whole-room sensors/,
    "Coordination block surfaces the node.notes string");
});


test("hub panel: Subsystems block counts grows / effectors / active", () => {
  const dom = _newDom();
  const onEff = {
    ...sampleEffector, id: "effector:1", current_state: "on", mode: "on",
  };
  const offEff = {
    ...sampleEffector, id: "effector:2", current_state: "off", mode: "off",
  };
  const grow2 = { ...sampleGrow, id: "grow:2" };
  const el = renderSidePanel({
    node: sampleHub,
    allNodes: [sampleHub, sampleGrow, grow2, onEff, offEff],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  // Subsystems counts: 2 grows, 2 effectors, 1 active. The block
  // renders each as its own .tp-kv-v cell so we inspect the values
  // directly rather than relying on whitespace word boundaries.
  const sub = el.querySelector(".tp-subsystems-grid");
  assert.ok(sub, "Subsystems block present (.tp-subsystems-grid)");
  const values = Array.from(sub.querySelectorAll(".tp-kv-v"))
    .map((v) => v.textContent.trim());
  assert.deepEqual(values, ["2", "2", "1"],
    `expected counts [grows=2, effectors=2, active=1], got ${JSON.stringify(values)}`);
});


// ─── Side panel opens via the regular card-body click ──────────────────


test("boot: effector cards no longer render an admin cog", async () => {
  // The cog used to live on the effector card and dispatch a
  // topology-open-config custom event the page boot listened for.
  // It was the only icon on any card and was redundant with the
  // page-level node-click handler that opens the side panel via
  // state.selectedNodeId — clicking the card body already opens the
  // panel. We removed the cog (and its CSS/listener) for consistency
  // with hub-card + topology-grow-card, neither of which has one.
  const dom = _bootDom("admin");
  await boot({ fetchFn: _mockFetch({
    hub: { id: "hub", kind: "hub", label: "MLSS Hub", sensors: {} },
    grows: [],
    effectors: [{
      id: "effector:42", kind: "effector", parent: "hub",
      label: "Cabinet fan", effector_type: "fan",
      mode: "auto", current_state: "off", is_enabled: 1,
    }],
    layout: {},
  }) });
  const doc = dom.window.document;
  const nodeEl = doc.querySelector(".tp-node[data-node-id='effector:42']");
  assert.ok(nodeEl, "effector node mounted in graph");
  assert.equal(
    nodeEl.querySelector(".tp-card-cog"), null,
    "admin-mode boot must NOT render an admin cog on the effector card",
  );
  assert.equal(
    nodeEl.querySelector('[data-action="open-config"]'), null,
    "no open-config target should be present",
  );
});


// ─── Side-panel density polish (operator-feedback fixes) ───────────────


test("effector panel: Mode bar is sized for the panel (not the on-card 18px)", () => {
  // The panel's Mode bar is the prototype's "bigseg" — larger than the
  // on-card mode bar so the operator can tap a segment confidently.
  // We assert the wrapper class is present so the CSS can theme it.
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const panelModeWrap = el.querySelector(".tp-sect-mode .tp-modebar, .tp-panel-modebar");
  assert.ok(panelModeWrap,
    "panel Mode section wrapper carries .tp-sect-mode (or .tp-panel-modebar) for sizing");
});


test("effector panel: Power section shows last-known power reading next to slider", () => {
  // The slider shows the operator's target; alongside it the panel
  // surfaces "Last known: 100%" so the operator can see what the plug
  // is actually doing today vs the staged change.
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    target_power: 75,
    current_state: "on",
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const lastKnown = el.querySelector(".tp-power-last-known");
  assert.ok(lastKnown,
    "Power section includes a .tp-power-last-known display");
});


test("effector panel: admin sees a Delete effector button at the bottom", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const del = el.querySelector("[data-testid='tp-delete-effector']");
  assert.ok(del, "admin sees a Delete effector button");
  assert.match(del.textContent.toLowerCase(), /delete/);
});


test("effector panel: non-admin does NOT see the Delete button", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: false, callbacks: {},
  });
  const del = el.querySelector("[data-testid='tp-delete-effector']");
  assert.equal(del, null,
    "viewers don't see the Delete effector button");
});


test("effector panel: Delete button click without confirm does NOT fire onDelete", () => {
  // The Delete handler uses window.confirm() to gate the destructive
  // call. JSDOM's default confirm() returns true; we stub it to false
  // here to assert the gate.
  const dom = _newDom();
  dom.window.confirm = () => false;
  let deleteCalls = 0;
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true,
    callbacks: { onDelete: () => { deleteCalls += 1; } },
  });
  el.querySelector("[data-testid='tp-delete-effector']")
    .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.equal(deleteCalls, 0,
    "Delete must wait for window.confirm() approval");
});


test("effector panel: Delete with confirm fires onDelete(effectorId)", () => {
  const dom = _newDom();
  dom.window.confirm = () => true;
  const calls = [];
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true,
    callbacks: { onDelete: (id) => calls.push(id) },
  });
  el.querySelector("[data-testid='tp-delete-effector']")
    .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.deepEqual(calls, ["effector:7"]);
});


test("grow panel: includes a soil moisture sparkline placeholder", () => {
  // The prototype renders a sparkline of soil moisture history in the
  // grow panel. Even without history yet, the SVG container is in the
  // DOM so a future sensor_update can populate it.
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleGrow, allNodes: [sampleHub, sampleGrow],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const spark = el.querySelector(".tp-grow-soil-spark");
  assert.ok(spark, "grow panel has a soil moisture sparkline container");
});


test("grow panel: plant_type renders as a chip element", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleGrow, allNodes: [sampleHub, sampleGrow],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const chip = el.querySelector(".tp-plant-chip");
  assert.ok(chip, "plant_type renders as a chip");
  assert.match(chip.textContent, /tomato/i);
});


test("hub panel: Subsystems block uses pill-styled count cells", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleHub, allNodes: [sampleHub, sampleGrow, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  // Pills carry a data-pill attribute so the CSS targets them
  // independently from the kv-grid styling.
  const pills = el.querySelectorAll(".tp-subsystems-grid [data-pill]");
  assert.ok(pills.length >= 3,
    `expected 3+ subsystems pills, got ${pills.length}`);
});


test("hub panel: includes a Recent activity section", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleHub, allNodes: [sampleHub, sampleGrow, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const headings = Array.from(el.querySelectorAll(".tp-sect-h"))
    .map((h) => h.textContent.trim().toLowerCase());
  assert.ok(headings.some((h) => h.includes("recent activity")),
    `expected a Recent activity section, got ${JSON.stringify(headings)}`);
});


// ─── Task 6 follow-up: Why? section on the effector panel ───────────────


test("effector panel (auto): includes a 'Why?' section under the Mode bar", () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    mode: "auto",
    last_evaluation: {
      decision: "on",
      evaluated_at: new Date(Date.now() - 3000).toISOString(),
      reasons: [
        {rule: "TemperatureRule", fired: true,  detail: "21.3°C > 20.0°C max"},
        {rule: "TVOCRule",        fired: false, detail: "120 < 500 max"},
      ],
    },
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const why = el.querySelector(".tp-why-section");
  assert.ok(why, "panel has a Why? section");
  // Decision pill is present
  assert.ok(why.querySelector(".tp-why-decision"),
    "decision pill present");
  // One reason row per rule (2 rules → 2 rows)
  const rows = why.querySelectorAll(".tp-why-reason");
  assert.equal(rows.length, 2, `expected 2 reason rows, got ${rows.length}`);
  // The detail strings come through
  assert.match(why.textContent, /21\.3/);
  assert.match(why.textContent, /TVOC/i);
});


test("effector panel (auto): Why? section shows 'ON because' on decision=on", () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    mode: "auto",
    last_evaluation: {
      decision: "on",
      evaluated_at: new Date().toISOString(),
      reasons: [{rule: "TemperatureRule", fired: true, detail: "hot"}],
    },
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const decision = el.querySelector(".tp-why-decision");
  assert.match(decision.textContent.toLowerCase(), /on/,
    "decision pill reads 'ON'");
});


test("effector panel (manual on): Why? section says 'Forced ON by operator'", () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    mode: "on",
    current_state: "on",
    last_evaluation: null,
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const why = el.querySelector(".tp-why-section");
  assert.ok(why, "panel still shows a Why? section in manual mode");
  assert.match(why.textContent.toLowerCase(), /forced on/,
    "manual on → 'Forced ON by operator'");
});


test("effector panel (manual off): Why? section says 'Forced OFF by operator'", () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    mode: "off",
    current_state: "off",
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const why = el.querySelector(".tp-why-section");
  assert.match(why.textContent.toLowerCase(), /forced off/);
});


test("effector panel (generic, no rules): Why? section says 'Manual control'", () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    effector_type: "generic",
    mode: "auto",
    last_evaluation: {
      decision: "off",
      evaluated_at: new Date().toISOString(),
      reasons: [],
    },
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const why = el.querySelector(".tp-why-section");
  assert.match(why.textContent.toLowerCase(), /manual control|no auto rules/);
});


test("effector panel (auto, never evaluated): Why? section says 'Not yet evaluated'", () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    mode: "auto",
    last_evaluation: null,
  };
  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const why = el.querySelector(".tp-why-section");
  assert.match(why.textContent.toLowerCase(), /not yet evaluated|waiting/);
});


test("boot: clicking close × on an open panel re-hides it", async () => {
  const dom = _bootDom();
  await boot({ fetchFn: _mockFetch({
    hub: { id: "hub", kind: "hub", label: "MLSS Hub", sensors: {} },
    grows: [],
    effectors: [{
      id: "effector:9", kind: "effector", parent: "hub",
      label: "Cabinet fan", effector_type: "fan",
      mode: "auto", current_state: "off", is_enabled: 1,
    }],
    layout: {},
  }) });
  const doc = dom.window.document;
  const host = doc.getElementById("tp-sidepanel-host");
  const nodeEl = doc.querySelector(".tp-node[data-node-id='effector:9']");
  nodeEl.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, button: 0, clientX: 0, clientY: 0,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, button: 0, clientX: 0, clientY: 0,
  }));
  // Visibility is carried by the HOST's `hidden` class (the CSS rule
  // `.tp-sidepanel:not(.hidden)` fires on the host, not the inner
  // child). After click, host should have lost `hidden`.
  assert.ok(!host.classList.contains("hidden"),
    "host loses 'hidden' class after node click — panel becomes visible");
  const aside = host.querySelector("aside.tp-sidepanel");
  assert.ok(aside, "child aside rendered inside the host");
  // Click the close × button.
  aside.querySelector("[data-testid='tp-sidepanel-close']")
    .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  // Post-close the host regains `hidden` AND its children are emptied —
  // see mountSidePanel() in page.mjs.
  assert.ok(host.classList.contains("hidden"),
    "host regains 'hidden' class after close — panel slides back off");
});


// ─── Task 13 — admin actions section ──────────────────────────────────────

test("effector panel admin: Edit button rendered when isAdmin=true", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const editBtn = el.querySelector("[data-action='edit-effector']");
  assert.ok(editBtn, "admin section has an Edit button");
  assert.match(editBtn.textContent.toLowerCase(), /edit/);
});


test("effector panel admin: Edit button absent when isAdmin=false", () => {
  const dom = _newDom();
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: false, callbacks: {},
  });
  assert.equal(
    el.querySelector("[data-action='edit-effector']"), null,
    "non-admin must not see Edit button",
  );
});


test("effector panel admin: Reconnect button rendered only for kasa protocol", () => {
  const dom = _newDom();
  const kasaNode = { ...sampleEffector, protocol: "kasa" };
  const kasaEl = renderSidePanel({
    node: kasaNode, allNodes: [sampleHub, kasaNode],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  assert.ok(
    kasaEl.querySelector("[data-action='reconnect-effector']"),
    "kasa node shows Reconnect button",
  );

  const tasmotaNode = { ...sampleEffector, protocol: "tasmota" };
  const tasmotaEl = renderSidePanel({
    node: tasmotaNode, allNodes: [sampleHub, tasmotaNode],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  assert.equal(
    tasmotaEl.querySelector("[data-action='reconnect-effector']"), null,
    "tasmota node must NOT show Reconnect button",
  );
});


test("effector panel admin: Enabled toggle reflects is_enabled state", () => {
  const dom = _newDom();
  // sampleEffector.is_enabled = 1 → data-on="1", text "Enabled"
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const toggle = el.querySelector(".tp-enabled-chip");
  assert.ok(toggle, "Enabled toggle rendered");
  assert.equal(toggle.dataset.on, "1", "data-on='1' when is_enabled=1");
  assert.match(toggle.textContent.toLowerCase(), /enabled/);

  // Disabled node → data-on="0", text "Disabled"
  const disabledNode = { ...sampleEffector, is_enabled: 0 };
  const el2 = renderSidePanel({
    node: disabledNode, allNodes: [sampleHub, disabledNode],
    doc: dom.window.document, isAdmin: true, callbacks: {},
  });
  const toggle2 = el2.querySelector(".tp-enabled-chip");
  assert.equal(toggle2.dataset.on, "0", "data-on='0' when is_enabled=0");
  assert.match(toggle2.textContent.toLowerCase(), /disabled/);
});


test("effector panel admin: clicking Edit fires onEdit(node)", () => {
  const dom = _newDom();
  const calls = [];
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true,
    callbacks: { onEdit: (n) => calls.push(n) },
  });
  el.querySelector("[data-action='edit-effector']")
    .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, sampleEffector.id);
});


test("effector panel admin: clicking Reconnect fires onReconnect(node)", () => {
  const dom = _newDom();
  const calls = [];
  const kasaNode = { ...sampleEffector, protocol: "kasa" };
  const el = renderSidePanel({
    node: kasaNode, allNodes: [sampleHub, kasaNode],
    doc: dom.window.document, isAdmin: true,
    callbacks: { onReconnect: (n) => calls.push(n) },
  });
  el.querySelector("[data-action='reconnect-effector']")
    .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, kasaNode.id);
});


test("effector panel admin: toggling Enabled fires onEnabledToggle(node, newValue)", () => {
  const dom = _newDom();
  const calls = [];
  // sampleEffector.is_enabled = 1 → clicking toggle passes !1 = false
  const el = renderSidePanel({
    node: sampleEffector, allNodes: [sampleHub, sampleEffector],
    doc: dom.window.document, isAdmin: true,
    callbacks: { onEnabledToggle: (n, v) => calls.push({ id: n.id, v }) },
  });
  el.querySelector(".tp-enabled-chip")
    .dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].id, sampleEffector.id);
  assert.equal(calls[0].v, false, "flipped from is_enabled=1 → false");
});


// ─── Power slider → PATCH target_power (topology backlog item 3) ──────────


test("power slider: change event fires PATCH with {target_power}", async () => {
  // Arrange a node with current_state="on" so the slider is not disabled
  // (disabled only when mode==="off" or current_state==="off").
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    id: "effector:7",
    mode: "auto",
    current_state: "on",
    target_power: null,
  };

  const patchCalls = [];
  function fakeFetch(url, opts) {
    patchCalls.push({ url, body: JSON.parse(opts.body) });
    return Promise.resolve({ ok: true, status: 200,
      async json() { return { target_power: 75 }; } });
  }

  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
    fetchFn: fakeFetch,
  });

  const slider = el.querySelector(".tp-power-slider");
  assert.ok(slider, "slider present");
  slider.value = "75";
  slider.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

  // The change handler is async; wait one microtask tick.
  await Promise.resolve();

  assert.equal(patchCalls.length, 1, "exactly one PATCH was made");
  assert.match(patchCalls[0].url, /\/api\/effectors\/7$/,
    "PATCH targets the numeric effector id");
  assert.deepEqual(patchCalls[0].body, { target_power: 75 },
    "body carries target_power as a number");
});


test("power slider: readout shows 'Saving...' during call and '75%' after success", async () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    id: "effector:7",
    mode: "auto",
    current_state: "on",
    target_power: null,
  };

  let resolveCall;
  const pending = new Promise((res) => { resolveCall = res; });
  function fakeFetch() {
    return pending.then(() => ({
      ok: true, status: 200,
      async json() { return { target_power: 75 }; },
    }));
  }

  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
    fetchFn: fakeFetch,
  });

  const slider = el.querySelector(".tp-power-slider");
  const readout = el.querySelector(".tp-slider-value");
  slider.value = "75";
  slider.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

  // Immediately after dispatch the readout should say "Saving…"
  await Promise.resolve();
  assert.match(readout.textContent, /saving/i,
    "readout shows 'Saving...' while the PATCH is in flight");

  // Resolve the fetch — readout should now say "75%".
  resolveCall();
  // Multiple ticks needed: the promise chain in updateEffector runs
  // r.json() then our .then(), then the slider handler's .then().
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(readout.textContent, "75%",
    "readout restored to '75%' after successful save");
});


test("power slider: on PATCH failure slider reverts and readout shows 'Save failed'", async () => {
  const dom = _newDom();
  const node = {
    ...sampleEffector,
    id: "effector:7",
    mode: "auto",
    current_state: "on",
    target_power: 50,
  };

  function fakeFetch() {
    return Promise.resolve({ ok: false, status: 500,
      async json() { return {}; } });
  }

  const el = renderSidePanel({
    node, allNodes: [sampleHub, node],
    doc: dom.window.document, isAdmin: true, callbacks: {},
    fetchFn: fakeFetch,
  });

  const slider = el.querySelector(".tp-power-slider");
  const readout = el.querySelector(".tp-slider-value");

  // Capture the value before the change.
  const valueBefore = slider.value;
  slider.value = "80";
  slider.dispatchEvent(new dom.window.Event("change", { bubbles: true }));

  // Wait for the rejected promise chain to settle (multiple microtask ticks).
  for (let i = 0; i < 10; i++) await Promise.resolve();

  assert.equal(slider.value, valueBefore,
    "slider reverted to its prior value after a failed PATCH");
  assert.match(readout.textContent, /save failed/i,
    "readout shows 'Save failed' after error");
});
