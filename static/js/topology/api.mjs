/**
 * Fetch wrappers for the topology endpoints (Phase 4 Task 4.3+).
 *
 * Every function accepts an optional `fetchFn` so tests can inject a
 * stub without monkey-patching the global. The promise resolves to
 * the parsed JSON body for the happy path; non-2xx responses throw
 * with a useful message so the boot module can paint a single
 * statusbar error rather than letting the promise chain dead-end.
 *
 * Pure HTTP — no DOM, no global state. Mirrors static/js/backup/api.mjs.
 */


/**
 * GET /api/topology — returns the full snapshot used by the first
 * paint of the /controls page:
 *   {
 *     hub:       { id, kind: "hub",      label, sensors, ... },
 *     grows:     [{ id, kind: "grow",    label, sensors, ... }, ...],
 *     effectors: [{ id, kind: "effector", parent, label, mode, ... }, ...],
 *     layout:    { "<node-id>": { x, y }, ... },
 *   }
 *
 * Subsequent live updates land via the SSE bus (Phase 10 wiring) — this
 * endpoint is just the cold-start fetch.
 */
export async function fetchTopology(fetchFn = fetch) {
  const r = await fetchFn("/api/topology");
  if (!r.ok) {
    throw new Error(`fetchTopology HTTP ${r.status}`);
  }
  return r.json();
}


/**
 * POST /api/effectors/<id>/state — set an effector's mode.
 *
 * Body is `{state: "auto"|"on"|"off"}`. `on` + `off` also flip
 * `auto_mode=0` server-side (forced override); `auto` re-enables
 * rule-driven control. Returns the parsed response body.
 *
 * Surfaced errors:
 *   * 400 — invalid state value (validated server-side).
 *   * 403 — viewer role (controller + admin only).
 *   * 404 — effector id not found.
 *
 * @param {number} effectorId Numeric smart_plugs.id (e.g. 1).
 * @param {"auto"|"on"|"off"} mode
 * @param {Function} [fetchFn=fetch] Stubbed in tests.
 */
export async function setEffectorState(effectorId, mode, fetchFn = fetch) {
  const r = await fetchFn(`/api/effectors/${effectorId}/state`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ state: mode }),
  });
  if (!r.ok) {
    throw new Error(`setEffectorState HTTP ${r.status}`);
  }
  return r.json();
}


/**
 * POST /api/effectors/layout/reset — admin-only nuke of all persisted
 * node positions (Phase 11 Task 11.2). The server truncates the
 * `node_layout` table and NULLs every `smart_plugs.layout_json`; the
 * client follows up with `autoLayout(nodes)` to repopulate defaults.
 *
 * @param {Function} [fetchFn=fetch]
 */
export async function resetLayout(fetchFn = fetch) {
  const r = await fetchFn("/api/effectors/layout/reset", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  if (!r.ok) {
    throw new Error(`resetLayout HTTP ${r.status}`);
  }
  if (r.status === 204) return null;
  return r.json();
}


/**
 * PATCH /api/effectors/layout — bulk-save the supplied node positions.
 *
 * The boot orchestrator debounces drag-ends (Phase 11 Task 11.1) and
 * calls this exactly once per debounce window with the accumulated
 * positions. Body shape matches the v2 endpoint:
 *
 *   { positions: [{ kind: 'hub'|'grow'|'effector', id, x, y }, ...] }
 *
 * Returns the parsed response body (`{saved: N}` on success).
 *
 * @param {Array<{kind: string, id: string|number, x: number, y: number}>} positions
 * @param {Function} [fetchFn=fetch]
 */
export async function patchLayout(positions, fetchFn = fetch) {
  const r = await fetchFn("/api/effectors/layout", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ positions }),
  });
  if (!r.ok) {
    throw new Error(`patchLayout HTTP ${r.status}`);
  }
  // 204 No Content has no body; guard the json() call in that case.
  if (r.status === 204) return null;
  return r.json();
}


/**
 * POST /api/effectors — admin only. Returns the created row object
 * (including the new `id`).
 *
 * @param {object} body  Row fields: label, effector_type, scope, kasa_host, etc.
 * @param {Function} [fetchFn=fetch]
 */
export async function createEffector(body, fetchFn = fetch) {
  const r = await fetchFn("/api/effectors", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    throw new Error(`createEffector HTTP ${r.status}`);
  }
  return r.json();
}


/**
 * PATCH /api/effectors/<id> — admin only. Returns the updated row.
 *
 * @param {number} id
 * @param {object} patch  Only the fields to change.
 * @param {Function} [fetchFn=fetch]
 */
export async function updateEffector(id, patch, fetchFn = fetch) {
  const r = await fetchFn(`/api/effectors/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!r.ok) {
    // Attempt to read a JSON error body — the server may include a
    // `fields` map for field-level validation messages (e.g. duplicate
    // kasa_host).  The modal's onSave handler re-throws this error; the
    // modal itself reads err.fields to render per-field inline messages.
    const body = await r.json().catch(() => ({}));
    const err = new Error(`updateEffector HTTP ${r.status}`);
    if (body && body.fields) err.fields = body.fields;
    throw err;
  }
  return r.json();
}


/**
 * DELETE /api/effectors/<id> — admin only.
 *
 * @param {number} id
 * @param {Function} [fetchFn=fetch]
 */
export async function deleteEffector(id, fetchFn = fetch) {
  const r = await fetchFn(`/api/effectors/${id}`, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
  });
  if (!r.ok) {
    throw new Error(`deleteEffector HTTP ${r.status}`);
  }
  if (r.status === 204) return null;
  return r.json();
}


/**
 * POST /api/effectors/<id>/reconnect — admin only. Rebuilds the
 * in-memory KasaSmartPlug handle without changing the DB row.
 *
 * @param {number} id
 * @param {Function} [fetchFn=fetch]
 */
export async function reconnectEffector(id, fetchFn = fetch) {
  const r = await fetchFn(`/api/effectors/${id}/reconnect`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
  });
  if (!r.ok) {
    throw new Error(`reconnectEffector HTTP ${r.status}`);
  }
  return r.json();
}

