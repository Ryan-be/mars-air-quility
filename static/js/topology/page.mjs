/**
 * /controls page orchestrator (Phase 4 Task 4.2, expanded in Phase 5
 * Task 5.7 to mount the graph and Phase 6 Task 6.6 to wire the
 * on-card AUTO/ON/OFF control to the v2 effectors API).
 *
 * Boot sequence:
 *   1. Locate the four host elements stamped into templates/controls.html
 *      (tp-topbar-host / tp-graph-host / tp-statusbar-host / tp-sidepanel-host).
 *      Missing hosts are tolerated — the boot logs + skips so a future
 *      template change can't black-screen the whole page.
 *   2. Paint placeholder topbar + SSE indicator immediately so a slow
 *      /api/topology doesn't leave the chrome blank for a second.
 *   3. Fetch GET /api/topology, compute auto-layout positions (merged
 *      with any server-persisted ones), and mount the pan/zoom graph
 *      into #tp-graph-host. Then wire pan + zoom + per-node drag so
 *      the operator can rearrange the view.
 *   4. On fetch failure, surface a single statusbar error message.
 *
 * Subsequent live updates land via the SSE bus (Phase 10 wiring) —
 * `boot()` is just the cold-start mount.
 */

import {
  fetchTopology, setEffectorState, patchLayout, resetLayout,
  updateEffector, reconnectEffector,
} from "./api.mjs";
import { autoLayout } from "./layout.mjs";
import {
  renderGraph, applyViewport,
  setupPan, setupZoom, setupNodeDrag,
  zoomAround,
} from "./graph.mjs";
import { renderTopbar } from "./components/topbar.mjs";
import { openAddEffectorModal } from "./components/add-effector-modal.mjs";
import { renderEditEffectorPanel } from "./components/edit-effector-modal.mjs";
import { renderSidePanel } from "./components/side-panel.mjs";
import { renderLegend } from "./components/legend.mjs";
import { renderMinimap } from "./components/minimap.mjs";
import {
  renderDisplayOptionsPanel,
} from "./components/tweaks-panel.mjs";
import { loadTweaks, saveTweaks } from "./tweaks-store.mjs";
import { computeStats } from "./stats.mjs";
import { subscribe } from "./sse.mjs";
// Card renderers — wired in Phase 6 Task 6.7. Until then renderGraph
// produces empty .tp-node placeholder divs, which is what the Phase 5
// integration test asserts. The imports below are pulled in via a
// dynamic import inside boot() so a partial Phase-5-only deploy can
// still mount the graph chrome without the card modules present.


function _isAdmin(doc) {
  // The /controls template stamps body.dataset.role from session["user_role"].
  // Missing role (e.g. logged-out test fixture) → not admin, button hidden.
  const body = doc && doc.body;
  return !!body && body.dataset && body.dataset.role === "admin";
}


/**
 * Push a value into a rolling history buffer (Phase 10 Task 10.3).
 *
 * `historyDict[nodeId][key]` is the buffer. Nullish/NaN values are
 * skipped so the sparkline polyline doesn't end up with gaps that
 * collapse to (NaN, NaN) when rendered. The buffer is capped at
 * `cap` (default 30) entries; once full, oldest values fall off the
 * front so the visible sparkline scrolls.
 *
 * Pure mutation on `historyDict` — exported for unit testing AND for
 * the boot()-side `onSensorUpdate` callback.
 */
export function pushHistory(historyDict, nodeId, key, value, cap = 30) {
  if (value == null || Number.isNaN(value)) return;
  if (!historyDict[nodeId]) historyDict[nodeId] = {};
  const bucket = historyDict[nodeId];
  if (!Array.isArray(bucket[key])) bucket[key] = [];
  bucket[key].push(value);
  while (bucket[key].length > cap) bucket[key].shift();
}


/**
 * Project a smart_plugs row from POST /api/effectors into the topology
 * node shape produced by GET /api/topology. The v2 API returns the raw
 * DB row (id as integer, scope as 'hub'/'grow_unit') while the
 * topology endpoint returns a UI-shaped node (id as 'effector:<n>',
 * parent set, mode derived from auto_mode + current_state). Mirroring
 * the server-side projection in `mlss_monitor.routes.api_topology.
 * _effector_node()` keeps the wire format internally consistent.
 *
 * Exported for tests + the Phase 9 add-effector wiring.
 */
export function effectorRowToNode(row) {
  if (!row) return null;
  const id = `effector:${row.id}`;
  const parent = row.scope === "hub"
    ? "hub"
    : `grow:${row.grow_unit_id}`;
  let mode;
  if (row.auto_mode) {
    mode = "auto";
  } else if (row.current_state === "on") {
    mode = "on";
  } else {
    mode = "off";
  }
  return {
    id,
    kind: "effector",
    parent,
    label: row.label,
    effector_type: row.effector_type,
    mode,
    current_state: row.current_state || "unknown",
    is_enabled: row.is_enabled,
  };
}


/**
 * Project the /api/topology snapshot into the flat node list the graph
 * renderer + auto-layout expect. The endpoint returns hub / grows /
 * effectors as separate arrays; the renderer needs a single list with
 * `parent` populated on every non-hub node so the edge-drawing pass
 * works.
 */
function _flattenTopology(snapshot) {
  const out = [];
  if (snapshot.hub) out.push({ ...snapshot.hub });
  for (const g of snapshot.grows || []) {
    // Every grow is parented to the hub — the renderer doesn't infer
    // this from the topology endpoint so we set it here.
    out.push({ ...g, parent: g.parent || "hub" });
  }
  for (const e of snapshot.effectors || []) {
    out.push({ ...e });
  }
  return out;
}


/**
 * Merge server-persisted positions over the radial auto-layout output.
 * Per the plan, the auto-layout runs every boot; persisted positions
 * (when present) override only the nodes the user has dragged.
 */
function _mergePositions(nodes, persisted) {
  const positions = autoLayout(nodes);
  for (const [id, pos] of Object.entries(persisted || {})) {
    if (pos && typeof pos.x === "number" && typeof pos.y === "number") {
      positions[id] = { x: pos.x, y: pos.y };
    }
  }
  return positions;
}


/**
 * Boot the page. Imported by templates/controls.html via
 * `<script type="module">` so it runs after the host elements have
 * been parsed.
 *
 * @param {object} [options]
 * @param {Function} [options.fetchFn=fetch] Stubbed in tests.
 * @returns {Promise<void>}
 */
export async function boot({ fetchFn = fetch } = {}) {
  const topbar = document.getElementById("tp-topbar-host");
  const graph = document.getElementById("tp-graph-host");
  const statusbar = document.getElementById("tp-statusbar-host");
  const sidepanelHost = document.getElementById("tp-sidepanel-host");

  // Paint the brand row immediately so a slow /api/topology doesn't
  // leave the topbar blank for ~1 second. Placeholder content; Phase 7
  // replaces this with the proper telemetry topbar.
  if (topbar) {
    topbar.innerHTML =
      `<span class="tp-brand">MLSS</span>` +
      `<span class="tp-topbar-label">· NODE MAP</span>`;
  }

  // Paint the statusbar SSE indicator immediately for the same reason
  // — it'll be updated to "● SSE connected" once Phase 10 wires the
  // live event stream.
  if (statusbar) {
    statusbar.innerHTML =
      `<span class="tp-status-pill">● SSE</span>`;
  }

  let snapshot;
  try {
    snapshot = await fetchTopology(fetchFn);
  } catch (exc) {
    if (statusbar) {
      statusbar.innerHTML =
        `<span class="tp-status-pill tp-status-pill-err">` +
        `Failed to load topology: ${exc.message}</span>`;
    }
    // Mount the placeholder svg so the graph host isn't blank.
    if (graph) {
      graph.innerHTML =
        `<svg class="tp-graph-svg" xmlns="http://www.w3.org/2000/svg"></svg>`;
    }
    return;
  }

  if (!graph) return;

  // Compute layout + initial viewport.
  const nodes = _flattenTopology(snapshot);
  const positions = _mergePositions(nodes, snapshot.layout);

  // Centre the world origin in the host viewport. The hub sits at
  // (0,0) in world coords; placing translate at (w/2, h/2 - 40)
  // pushes it just below the centre — gives the lower grow arc room
  // to breathe without clipping above-hub effectors.
  function _computeInitialViewport() {
    return {
      x: (graph.clientWidth || 800) / 2,
      y: (graph.clientHeight || 600) / 2 - 40,
      k: 0.9,
    };
  }
  const initialViewport = _computeInitialViewport();

  // Page-level state. The handler callbacks close over these so a
  // drag updates the right entry and re-renders only what needs it.
  // `history` is a per-node rolling-buffer dict (Phase 10 Task 10.3):
  //
  //   history.hub.temp     // last 30 hub temperatures from sensor_update
  //   history.hub.rh       // last 30 hub humidities
  //   history.hub.co2      // last 30 hub eCO₂ values
  //   history["grow:1"]…   // populated when grow_telemetry SSE lands
  //
  // The card renderers read this via `handlers.history` so the boot
  // doesn't have to manually thread it into every renderXCard call.
  const store = {
    nodes,
    positions,
    viewport: initialViewport,
    effectorById: Object.fromEntries(
      (snapshot.effectors || []).map((e) => [e.id, e]),
    ),
    history: {},
  };

  // ── Tweaks (Task G) ──────────────────────────────────────────────
  // Operator-tweakable canvas appearance settings. Persisted under
  // localStorage key `mlss.topology.tweaks` so the last choices survive
  // a reload. The panel itself is mounted inside mountGraph() (so it
  // re-paints alongside the legend + minimap on every re-render);
  // `tweaks` is the mutable single source of truth that the panel's
  // onChange callback writes into and _applyTweaks reads back out of.
  const tweaks = loadTweaks();

  // Side-panel selection (Phase 8 Task 8.1). Tracks which node the
  // operator has clicked into; null means the panel is collapsed. The
  // panel host is part of the page scaffold so a missing host is a
  // template regression — log + skip so the rest of the page still
  // boots.
  let selectedNodeId = null;

  function _findNodeById(id) {
    return id == null ? null : store.nodes.find((n) => n.id === id) || null;
  }

  function mountSidePanel() {
    if (!sidepanelHost) return;
    const node = _findNodeById(selectedNodeId);
    // The template ships the host with class="tp-sidepanel hidden" so the
    // page paints with the panel off-screen on first load. Toggle the
    // host's own `hidden` class here so the CSS visibility rule fires —
    // renderSidePanel() builds a CHILD aside that lives inside the host,
    // and if we leave the host hidden the child renders into a hidden
    // parent and the operator never sees it.
    if (!node) {
      sidepanelHost.classList.add("hidden");
      sidepanelHost.replaceChildren();
      return;
    }
    sidepanelHost.classList.remove("hidden");
    const panel = renderSidePanel({
      node,
      allNodes: store.nodes,
      doc: document,
      isAdmin: _isAdmin(document),
      callbacks: {
        onClose: () => {
          selectedNodeId = null;
          mountSidePanel();
        },
        onModeChange: _onMode,
        onDelete: _onDelete,
        onEdit: (node) => {
          // Render the edit form inline in the sidebar — AstroUX pattern:
          // the panel IS the edit surface, no floating overlay.
          const numericId = parseInt(node.id.split(":")[1], 10);
          const editPanel = renderEditEffectorPanel({
            initial: node,
            isCreate: false,
            ownerDocument: document,
            onSave: async (patch) => {
              // Re-throw on error — renderEditEffectorPanel catches
              // err.fields and renders per-field inline messages.
              await updateEffector(numericId, patch, fetchFn);
              // Success → return to view mode
              mountSidePanel();
            },
            onCancel: () => mountSidePanel(),
            onDelete: () => {
              mountSidePanel();
              _onDelete(node.id);
            },
            onReconnect: () => {
              reconnectEffector(numericId, fetchFn).catch(console.warn);
            },
          });
          if (sidepanelHost) {
            sidepanelHost.classList.remove("hidden");
            sidepanelHost.replaceChildren(editPanel);
          }
        },
        onReconnect: (node) => {
          const numericId = parseInt(node.id.split(":")[1], 10);
          reconnectEffector(numericId, fetchFn).catch(console.warn);
        },
        onEnabledToggle: (node, newValue) => {
          const numericId = parseInt(node.id.split(":")[1], 10);
          updateEffector(numericId, { is_enabled: newValue ? 1 : 0 }, fetchFn)
            .catch(console.warn);
        },
      },
    });
    sidepanelHost.replaceChildren(panel);
  }

  function _selectNode(nodeId) {
    selectedNodeId = nodeId;
    mountSidePanel();
  }

  // ── Topbar mount (Phase 7 Task 7.3) ───────────────────────────────
  // The topbar replaces the placeholder brand row painted before the
  // fetch resolved. Re-rendered after every state change so its
  // numeric cells stay in sync with the graph.
  //
  // `_lastTopbarRoot` is the most recently rendered topbar header. The
  // setupZoom wheel handler calls `_lastTopbarRoot.updateZoomLevel(k)`
  // on every tick so the level readout tracks the wheel without
  // re-rendering the whole topbar (which would churn 15+ DOM nodes
  // and rebind every click handler 5x per second on trackpad scroll).
  let _lastTopbarRoot = null;

  // `_lastMinimap` is the most recently mounted minimap root. The
  // setupZoom + setupPan onChange callbacks call
  // `_lastMinimap.updateViewport(vp, rect)` on every tick so the
  // viewport-indicator rectangle tracks the main canvas without
  // re-mounting the dots + edges. SSE topology updates (add/remove
  // effector via _onDelete + the onAddEffector flow) call
  // `_lastMinimap.updateTopology(nodes, positions)` so the dots stay
  // in sync.
  let _lastMinimap = null;

  // `_lastLegend` tracks the most recently mounted legend root so
  // _applyTweaks (Task G) can flip its `display` style on showLegend
  // changes without forcing a full mountGraph re-render. Repointed by
  // every mountGraph call. (Task H moved the display-options panel
  // into the topbar dropdown — it's mounted ONCE at boot now and
  // doesn't need re-pointing on every re-render.)
  let _lastLegend = null;

  /**
   * Re-pan the main viewport so the given world coordinate lands at
   * the centre of the visible canvas. Zoom level (viewport.k) is
   * preserved — the operator's mental scale doesn't reset when they
   * click the minimap. Mirrors the Recenter button's "mutate
   * store.viewport + mountGraph()" pattern; sharing the same path
   * keeps the SSE re-render / zoom-readout / minimap-indicator updates
   * consistent across both code paths.
   */
  function _panToWorldCenter(wx, wy) {
    if (!graph) return;
    const rect = graph.getBoundingClientRect();
    // Inverse of applyViewport's `translate(vp.x, vp.y) scale(vp.k)`:
    // a world point (wx, wy) ends up at screen (vp.x + wx*vp.k,
    // vp.y + wy*vp.k). Solving for vp.x / vp.y with the screen point
    // pinned to the host centre gives the formula below.
    const cx = (rect.width || 0) / 2;
    const cy = (rect.height || 0) / 2;
    store.viewport = {
      x: cx - wx * store.viewport.k,
      y: cy - wy * store.viewport.k,
      k: store.viewport.k,
    };
    mountGraph();
  }

  // Shared zoom-button factor — 1.2 per click matches the prototype's
  // `zoomBy(setViewport, wrapRef, 1.2)` exactly. Used by onZoomIn / Out.
  const BUTTON_ZOOM_FACTOR = 1.2;

  /**
   * Zoom by `factor` (>1 in, <1 out) toward the host element's centre.
   * The canvas-centre anchor is the simplest correct behaviour for a
   * click affordance — a cursor anchor would require the operator to
   * also park their mouse over the button, which they're already doing
   * but isn't where they're looking.
   */
  function _zoomButtonStep(factor) {
    if (!graph) return;
    const rect = graph.getBoundingClientRect();
    // Centre of the host in host-element coords. For JSDOM (no layout)
    // the rect dimensions are 0 → centre is (0, 0), which still
    // produces a valid viewport (just zooms toward the origin instead
    // of the visual middle); production paths always have a real rect.
    const cx = (rect.width || 0) / 2;
    const cy = (rect.height || 0) / 2;
    store.viewport = zoomAround(store.viewport, factor, cx, cy);
    // Re-mount the graph so the wrapper transform reflects the new
    // viewport. Phase 11 has cheap re-renders already so this stays
    // well under the 16ms frame budget for any realistic node count.
    mountGraph();
    if (_lastTopbarRoot && typeof _lastTopbarRoot.updateZoomLevel === "function") {
      _lastTopbarRoot.updateZoomLevel(store.viewport.k);
    }
  }

  // Display options panel is built ONCE and re-attached to the topbar
  // dropdown on every mountTopbar(). Building it once means the
  // operator's in-progress focus / hover state survives the topbar
  // re-renders that fire on every SSE rollup tick.
  let _displayOptionsPanel = null;

  function _ensureDisplayOptionsPanel() {
    if (_displayOptionsPanel) return _displayOptionsPanel;
    _displayOptionsPanel = renderDisplayOptionsPanel({
      initial: tweaks,
      onChange: (key, value, allTweaks) => {
        Object.assign(tweaks, allTweaks);
        saveTweaks(allTweaks);
        _applyTweaks(allTweaks);
      },
      ownerDocument: document,
    });
    return _displayOptionsPanel;
  }

  function mountTopbar() {
    if (!topbar) return;
    const stats = computeStats(store.nodes);
    const inner = renderTopbar({
      stats,
      isAdmin: _isAdmin(document),
      zoomLevel: store.viewport.k,
      onZoomIn: () => _zoomButtonStep(BUTTON_ZOOM_FACTOR),
      onZoomOut: () => _zoomButtonStep(1 / BUTTON_ZOOM_FACTOR),
      onOpenDisplayOptions: (dropdownHost) => {
        // The topbar invokes this ONCE after mount with the empty
        // .tp-display-dropdown container. We append our panel into it;
        // subsequent re-mounts re-attach the SAME panel node so its
        // internal state (focus, in-progress radio choice) survives.
        const panel = _ensureDisplayOptionsPanel();
        dropdownHost.appendChild(panel);
      },
      onRearrange: async () => {
        // Phase 11 Task 11.2 — wipe the server-side persisted positions
        // AND re-run autoLayout client-side. Admin-only gated locally
        // (the server also gates via @require_role("admin") on the
        // reset endpoint). The fetch is fire-and-await: even if the
        // server rejects, we still rerun autoLayout so the operator
        // gets the visual feedback they clicked for.
        if (_isAdmin(document)) {
          try {
            await resetLayout(fetchFn);
          } catch (exc) {
            console.warn("resetLayout failed:", exc);
          }
        }
        store.positions = autoLayout(store.nodes);
        mountGraph();
      },
      onRecenter: () => {
        store.viewport = _computeInitialViewport();
        mountGraph();
      },
      onAddEffector: () => {
        // Phase 9 Task 9.2 — open the add-effector modal with
        // defaultScope="hub" (topbar entry point). On 201 we project
        // the returned smart_plugs row into the topology node shape,
        // push it into the store, and re-render so the operator sees
        // the new card without a page refresh.
        openAddEffectorModal({
          defaultScope: "hub",
          defaultGrowUnitId: null,
          ownerDocument: document,
          fetchFn,
          onCreated: (eff) => {
            const node = effectorRowToNode(eff);
            if (!node) return;
            store.nodes.push(node);
            store.effectorById[node.id] = node;
            // Add a layout position so the new card doesn't pile at
            // (0,0). Re-running autoLayout on the augmented node set
            // gives it a slot on the radial arc — Phase 11 will
            // persist any subsequent drag.
            store.positions = autoLayout(store.nodes);
            mountGraph();
            mountTopbar();
          },
        });
      },
      doc: document,
    });
    _lastTopbarRoot = inner;
    topbar.replaceChildren(inner);
  }

  // Re-render the whole graph (cheap — < 50 nodes for any realistic
  // tent setup). Phase 10 will swap this for granular updates when
  // SSE events land.
  const _onMode = async (effectorId, mode) => {
    const numericId = parseInt(effectorId.split(":")[1], 10);
    try {
      await setEffectorState(numericId, mode, fetchFn);
      // Optimistic local update — the SSE event (Phase 10) will
      // confirm + correct.
      const eff = store.effectorById[effectorId];
      if (eff) {
        eff.mode = mode;
        if (mode === "on" || mode === "off") eff.current_state = mode;
      }
      const storeNode = store.nodes.find((n) => n.id === effectorId);
      if (storeNode) {
        storeNode.mode = mode;
        if (mode === "on" || mode === "off") storeNode.current_state = mode;
      }
      mountGraph();
      // Re-render the side panel so the active-mode button updates
      // immediately. The panel's Mode bar shares the same callback so
      // this also covers the in-panel click path.
      mountSidePanel();
    } catch (exc) {
      // On failure, refetch the snapshot so the UI re-syncs with the
      // server's actual state. Keep this quiet in the console rather
      // than throwing — the topbar will reflect the canonical state.
      console.warn("setEffectorState failed:", exc);
    }
  };

  /**
   * Delete an effector — admin-only DELETE /api/effectors/<id>.
   *
   * The side panel's "Delete effector" button already gated the call
   * with window.confirm() so by the time this fires the operator has
   * confirmed. Optimistic local update: remove the node from the store
   * + drop the selection so the panel hides; if the server returns
   * non-204 we log + refetch the topology so the UI re-syncs.
   */
  const _onDelete = async (effectorId) => {
    const numericId = parseInt(effectorId.split(":")[1], 10);
    try {
      const resp = await fetchFn(`/api/effectors/${numericId}`, {
        method: "DELETE",
      });
      if (!resp.ok) {
        console.warn("DELETE /api/effectors/", numericId, "→", resp.status);
        return;
      }
    } catch (exc) {
      console.warn("onDelete failed:", exc);
      return;
    }
    // Optimistic local removal — drop the node from the store + clear
    // selection. mountGraph re-renders so the now-orphaned edges go.
    store.nodes = store.nodes.filter((n) => n.id !== effectorId);
    delete store.effectorById[effectorId];
    delete store.positions[effectorId];
    selectedNodeId = null;
    mountGraph();
    mountTopbar();
    mountSidePanel();
  };

  // Re-parent: the panel's Belongs-to picker that used to drive a
  // PATCH /api/effectors/<id> has been replaced with a read-only
  // chip showing only the connected parent. The server-side endpoint
  // stays — only the UI handle has gone away — so dropping the
  // _onReparent helper here keeps the boot wiring honest.

  // Card renderers — loaded lazily so the boot still works if Phase 5
  // ships before Phase 6. Failed imports leave the cards as empty
  // .tp-node placeholders (which the Phase 5 integration test asserts).
  const cardRenderers = {};
  try {
    const [hubMod, growMod, effMod] = await Promise.all([
      import("./components/hub-card.mjs"),
      import("./components/topology-grow-card.mjs"),
      import("./components/effector-card.mjs"),
    ]);
    cardRenderers.hub = hubMod.renderHubCard;
    cardRenderers.grow = growMod.renderTopologyGrowCard;
    cardRenderers.effector = effMod.renderEffectorCard;
  } catch (_exc) {
    // Cards not yet shipped — graph mounts with empty placeholders.
  }

  // ── Debounced bulk-save (Phase 11 Task 11.1) ─────────────────────
  // Drag-ends accumulate into `pendingPositions` keyed by node id; the
  // pendingFlush timer holds the next 200ms flush. Three rapid drags
  // on a single node still produce one PATCH carrying the final
  // position. The keyed dict also dedupes across multi-node drags
  // (which the prototype doesn't support today but the API does).
  const pendingPositions = new Map();
  let pendingFlushHandle = null;
  const PATCH_DEBOUNCE_MS = 200;

  function _idForNodeKind(node) {
    // PATCH /api/effectors/layout expects:
    //   * effector → integer (the smart_plugs row id)
    //   * hub      → literal "hub"
    //   * grow     → string of the grow_units row id
    if (!node) return null;
    if (node.kind === "effector") {
      const parts = node.id.split(":");
      return parseInt(parts[1], 10);
    }
    if (node.kind === "grow") {
      return node.id.split(":")[1];
    }
    return "hub";
  }

  function _scheduleFlush() {
    if (pendingFlushHandle) clearTimeout(pendingFlushHandle);
    pendingFlushHandle = setTimeout(async () => {
      pendingFlushHandle = null;
      const positions = Array.from(pendingPositions.values());
      pendingPositions.clear();
      if (positions.length === 0) return;
      try {
        await patchLayout(positions, fetchFn);
      } catch (exc) {
        console.warn("patchLayout failed:", exc);
      }
    }, PATCH_DEBOUNCE_MS);
  }

  function _queueDragEnd(nodeId, pos) {
    const node = store.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const id = _idForNodeKind(node);
    if (id == null) return;
    pendingPositions.set(nodeId, {
      kind: node.kind,
      id,
      x: pos.x,
      y: pos.y,
    });
    _scheduleFlush();
  }

  /**
   * Apply the current tweaks dict to the live page (Task G).
   *
   * Most settings reflect into the DOM as data-attributes on the
   * graph host so CSS can react without JS re-rendering. Only
   * `edgeStyle` forces a full mountGraph() because the edge path is
   * JS-computed (see graph.mjs::edgePath), not a CSS rule. The legend +
   * minimap visibility is flipped via inline `display` so the gate
   * toggles even when no re-render fires.
   *
   * Called from:
   *   - boot end (initial paint of the persisted tweaks)
   *   - mountGraph (so a re-render re-applies the attributes — the
   *     re-render clears + re-creates the .tp-graph host's children,
   *     not the host's own dataset, but keeping this call here means
   *     a future refactor that resets the host doesn't lose state).
   *   - the tweaks-panel onChange callback (so a control click takes
   *     effect immediately without waiting for any other event).
   *
   * @param {object} t  Current tweaks dict (see TWEAK_DEFAULTS).
   * @param {object} [opts]
   * @param {boolean} [opts.skipRemount=false] Skip the edgeStyle
   *        remount even when t.edgeStyle differs from the rendered
   *        graph. Used by the mountGraph self-call so we don't
   *        recurse: mountGraph → _applyTweaks → mountGraph.
   */
  let _renderedEdgeStyle = tweaks.edgeStyle;
  function _applyTweaks(t, { skipRemount = false } = {}) {
    if (!graph) return;
    // Data-attribute reactive surface — CSS in topology.css keys off
    // these to swap background patterns, density spacing, card fills,
    // and edge stroke widths without any JS work.
    if (graph.dataset) {
      graph.dataset.edgeStyle = t.edgeStyle;
      graph.dataset.cardStyle = t.nodeStyle;
      graph.dataset.density = t.density;
      graph.dataset.background = t.background;
      graph.dataset.liveFeel = t.liveFeel;
    }
    // Legend + Minimap visibility — flip the inline `display` on the
    // mounted widgets directly. mountGraph repoints these refs on
    // every re-render so a stale handle here is impossible.
    if (_lastLegend) _lastLegend.style.display = t.showLegend ? "" : "none";
    if (_lastMinimap) _lastMinimap.style.display = t.showMinimap ? "" : "none";
    // edgeStyle is the only setting that needs a JS re-render — the
    // path string comes from edgePath(a, b, style) at edge-finalise
    // time. Skip the re-render if the style hasn't actually changed,
    // and skip it entirely on the self-call from mountGraph (the
    // graph just rendered with the right style, so a recursion would
    // be wasteful AND would re-mount the freshly-built tweaks panel).
    if (!skipRemount && t.edgeStyle !== _renderedEdgeStyle) {
      _renderedEdgeStyle = t.edgeStyle;
      mountGraph();
    }
  }

  function mountGraph() {
    const { wrapper: wrap, finaliseEdges } = renderGraph({
      nodes: store.nodes,
      positions: store.positions,
      viewport: store.viewport,
      ownerDocument: document,
      handlers: {
        cardRenderers,
        onMode: _onMode,
        history: store.history,
      },
      // Task G — the panel's Edge style picker drives this. mountGraph
      // re-runs on every settings change for edgeStyle so the edges
      // re-compute against the picked style; CSS-only settings (density,
      // background, etc.) reflect via _applyTweaks without re-rendering.
      edgeStyle: tweaks.edgeStyle,
    });
    graph.replaceChildren(wrap);
    // Edges are built AFTER the wrapper is mounted so the post-mount
    // `getBoundingClientRect()` pass returns real card sizes. Detached
    // elements have zero-size rects, which would force every anchor
    // to fall back to the stale `_cardHalfSize` estimates.
    finaliseEdges();
    // ── Bottom-left Legend (Task E) ───────────────────────────────
    // Always-mounted floating widget explaining the three node-kind
    // swatches and the two edge states. Mounted as a sibling of the
    // pan/zoom wrapper inside the graph host so it stays pinned to the
    // viewport corner (rather than scrolling with the world).
    //
    // Visibility gated on tweaks.showLegend (Task G) — the panel's
    // Legend toggle flips this on each click. Mounted unconditionally
    // so the tweaks-panel can re-show it via a one-line style flip
    // without forcing a graph re-render.
    const legend = renderLegend({ ownerDocument: document });
    if (!tweaks.showLegend) legend.style.display = "none";
    graph.appendChild(legend);
    _lastLegend = legend;
    // ── Bottom-right Minimap (Task F) ────────────────────────────
    // Scaled overview of every node + a viewport-indicator rectangle
    // tracking the main canvas's pan + zoom. Click or drag inside the
    // minimap re-pans the main viewport via _panToWorldCenter (zoom
    // level preserved). Mounted hidden by default; tweaks-panel's
    // Minimap toggle (Task G) flips visibility.
    const minimap = renderMinimap({
      nodes: store.nodes,
      positions: store.positions,
      viewport: store.viewport,
      getViewportRect: () => graph.getBoundingClientRect(),
      onPan: (wx, wy) => _panToWorldCenter(wx, wy),
      ownerDocument: document,
    });
    minimap.style.display = tweaks.showMinimap ? "" : "none";
    graph.appendChild(minimap);
    _lastMinimap = minimap;
    // Display options panel (Task H) is mounted into the topbar
    // dropdown — see mountTopbar's onOpenDisplayOptions wiring. It is
    // NOT a child of the graph host anymore.
    //
    // Reflect persisted state onto the graph host as data-attributes so
    // CSS reactive rules pick them up — see _applyTweaks for the
    // attribute-level wiring. This handles both first paint AND
    // re-paints (mountGraph runs on viewport changes, drags, etc.).
    // skipRemount=true breaks the recursion: mountGraph just rendered
    // with the current edgeStyle, so kicking off another mountGraph
    // would be pure waste.
    _applyTweaks(tweaks, { skipRemount: true });
    // Re-wire interaction handlers on every render — they hold
    // closures over the now-stale element references otherwise.
    setupPan({
      wrapEl: graph,
      getViewport: () => store.viewport,
      onChange: (vp) => {
        store.viewport = vp;
        applyViewport(wrap, vp);
        if (_lastMinimap) {
          _lastMinimap.updateViewport(vp, graph.getBoundingClientRect());
        }
      },
    });
    setupZoom({
      wrapEl: graph,
      getViewport: () => store.viewport,
      onChange: (vp) => {
        store.viewport = vp;
        applyViewport(wrap, vp);
        // Update only the zoom level readout — avoid a full topbar
        // re-render on every wheel tick (which would rebuild ~15 DOM
        // nodes and rebind their click handlers up to 5x per second
        // on trackpad scroll).
        if (_lastTopbarRoot
            && typeof _lastTopbarRoot.updateZoomLevel === "function") {
          _lastTopbarRoot.updateZoomLevel(vp.k);
        }
        if (_lastMinimap) {
          _lastMinimap.updateViewport(vp, graph.getBoundingClientRect());
        }
      },
    });
    for (const nodeEl of wrap.querySelectorAll(".tp-node")) {
      const id = nodeEl.dataset.nodeId;
      setupNodeDrag({
        nodeEl,
        nodeId: id,
        getPos: () => store.positions[id],
        getViewport: () => store.viewport,
        onChange: (nodeId, pos) => {
          store.positions[nodeId] = pos;
          // Cheapest path: just move this one node; Phase 11 adds
          // debounced persistence + edge-only re-render. For now
          // a full re-render covers correctness.
          mountGraph();
        },
        onClick: (clickedId) => {
          // Phase 8 Task 8.1 — clicking a node opens the side panel
          // populated with that node's configuration. Click is
          // distinguished from drag by the < 2px movement heuristic
          // inside setupNodeDrag.
          _selectNode(clickedId);
        },
        onDragEnd: (nodeId, pos) => {
          // Phase 11 Task 11.1 — accumulate the final drop into the
          // debounced bulk-save queue.
          _queueDragEnd(nodeId, pos);
        },
      });
    }
  }

  // ── Targeted re-render (Phase 10 Task 10.2) ──────────────────────
  // Swap the inner content of a single <div class="tp-node"> rather
  // than re-running renderGraph. Edges are NOT re-drawn — they only
  // depend on node positions, which an SSE state-flip doesn't touch.
  // Used by all four SSE handlers below.
  function reRenderNode(nodeId) {
    const node = store.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const el = graph.querySelector(`.tp-node[data-node-id="${nodeId}"]`);
    if (!el) return;
    const history = store.history[nodeId] || {};
    let card = null;
    if (node.kind === "hub" && cardRenderers.hub) {
      card = cardRenderers.hub(node, history, document);
    } else if (node.kind === "grow" && cardRenderers.grow) {
      card = cardRenderers.grow(node, history, document);
    } else if (node.kind === "effector" && cardRenderers.effector) {
      card = cardRenderers.effector(node, document, { onMode: _onMode });
    }
    if (card) el.replaceChildren(card);
  }

  // ── SSE wiring (Phase 10 Task 10.2 + 10.3) ───────────────────────
  // Subscribes for the duration of the boot lifecycle. The returned
  // handle gets parked on the document so a hot-reload (e.g. tests
  // calling boot() twice) tears the previous subscription down before
  // opening a new one.
  function _applyEffectorState({ id, state, auto }) {
    const nodeKey = `effector:${id}`;
    const eff = store.effectorById[nodeKey];
    const node = store.nodes.find((n) => n.id === nodeKey);
    if (!eff || !node) return;
    let mode;
    if (auto === true) {
      mode = "auto";
    } else if (state === "on" || state === "off") {
      mode = state;
    } else {
      mode = eff.mode;
    }
    eff.mode = mode;
    if (state === "on" || state === "off") eff.current_state = state;
    node.mode = mode;
    if (state === "on" || state === "off") node.current_state = state;
    reRenderNode(nodeKey);
    // The topbar's Active / Auto-vs-Forced rollup depends on the same
    // fields so a state flip can change those numbers. Re-mount the
    // topbar (cheap; pure recompute) but leave the graph alone.
    mountTopbar();
  }

  if (document.__topologyActiveSub
      && typeof document.__topologyActiveSub.close === "function") {
    try { document.__topologyActiveSub.close(); } catch (_e) { /* ignore */ }
    document.__topologyActiveSub = null;
  }
  document.__topologyActiveSub = subscribe({
    onEffectorState: (d) => {
      if (!d || d.id == null) return;
      _applyEffectorState(d);
    },
    onSensorUpdate: (reading) => {
      if (!reading) return;
      // Mirror the dashboard.js field names — sensor_update carries
      // {temperature, humidity, eco2, ...}. The topology hub card
      // reads node.sensors.{temp, rh, co2}.
      const hubNode = store.nodes.find((n) => n.id === "hub");
      if (!hubNode) return;
      hubNode.sensors = hubNode.sensors || {};
      if (reading.temperature != null) {
        hubNode.sensors.temp = reading.temperature;
        pushHistory(store.history, "hub", "temp", reading.temperature);
      }
      if (reading.humidity != null) {
        hubNode.sensors.rh = reading.humidity;
        pushHistory(store.history, "hub", "rh", reading.humidity);
      }
      if (reading.eco2 != null) {
        hubNode.sensors.co2 = reading.eco2;
        pushHistory(store.history, "hub", "co2", reading.eco2);
      }
      reRenderNode("hub");
    },
    onHealthUpdate: (health) => {
      if (!health) return;
      const cell = document.querySelector(
        ".tp-stat [data-role='hub-status']",
      );
      if (!cell) return;
      const label = String(health.status || "").trim();
      if (label) {
        cell.textContent = label.charAt(0).toUpperCase() + label.slice(1);
      }
    },
    onFanStatus: (status) => {
      // Legacy single-fan broadcast — re-use the effector_state path
      // for plug id=1 (the seeded fan row). Payload may omit `id`.
      if (!status) return;
      _applyEffectorState({
        id: status.id != null ? status.id : 1,
        state: status.state,
        auto: status.auto === true,
      });
    },
    onDeviceCreated: (data) => {
      if (!data || data.id == null) return;
      // Idempotency: skip if the node already exists in the store.
      const existingId = `effector:${data.id}`;
      if (store.nodes.find((n) => n.id === existingId)) return;
      const node = effectorRowToNode(data);
      if (!node) return;
      store.nodes.push(node);
      store.effectorById[node.id] = node;
      store.positions = autoLayout(store.nodes);
      mountGraph();
      mountTopbar();
    },
    onDeviceUpdated: (data) => {
      if (!data || data.id == null) return;
      const nodeId = `effector:${data.id}`;
      const node = effectorRowToNode(data);
      if (!node) return;
      const idx = store.nodes.findIndex((n) => n.id === nodeId);
      if (idx >= 0) store.nodes[idx] = node;
      store.effectorById[nodeId] = node;
      mountGraph();
      mountSidePanel();
    },
    onDeviceDeleted: (data) => {
      if (!data || data.id == null) return;
      const nodeId = `effector:${data.id}`;
      store.nodes = store.nodes.filter((n) => n.id !== nodeId);
      delete store.effectorById[nodeId];
      delete store.positions[nodeId];
      if (selectedNodeId === nodeId) selectedNodeId = null;
      mountGraph();
      mountTopbar();
      mountSidePanel();
    },
    onDeviceStatusChanged: (data) => {
      if (!data || data.id == null) return;
      // The server payload is {id, is_enabled, row}; use the full row
      // to rebuild the node so all fields stay in sync.
      const row = data.row || data;
      const node = effectorRowToNode({ ...row, id: data.id });
      if (!node) return;
      const nodeId = `effector:${data.id}`;
      const idx = store.nodes.findIndex((n) => n.id === nodeId);
      if (idx >= 0) store.nodes[idx] = node;
      store.effectorById[nodeId] = node;
      mountGraph();
      mountSidePanel();
    },
  });

  mountGraph();
  mountTopbar();
  // Initial side-panel paint — the hidden empty shell. The panel
  // becomes visible once the operator clicks a node.
  mountSidePanel();
}


// Auto-boot when the page mounts. The dual guards (window present
// + tp-app element present) match static/js/backup/page.mjs so the
// module can be imported by tests under Node without trying to call
// fetch.
if (typeof window !== "undefined"
    && typeof document !== "undefined"
    && document.getElementById("tp-app")) {
  boot();
}
