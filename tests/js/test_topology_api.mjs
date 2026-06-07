/**
 * Tests for the CRUD + reconnect API helpers in
 * static/js/topology/api.mjs (Task 10).
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  createEffector,
  updateEffector,
  deleteEffector,
  reconnectEffector,
} from "../../static/js/topology/api.mjs";


test("createEffector POSTs to /api/effectors with the body", async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, async json() { return { id: 7 }; } };
  };
  const res = await createEffector({
    label: "Fan", effector_type: "fan", scope: "hub", kasa_host: "192.0.2.1",
  }, fetchFn);
  assert.equal(calls[0].url, "/api/effectors");
  assert.equal(calls[0].opts.method, "POST");
  assert.equal(res.id, 7);
});

test("updateEffector PATCHes /api/effectors/<id>", async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, async json() { return { id: 7, label: "New" }; } };
  };
  const res = await updateEffector(7, { label: "New" }, fetchFn);
  assert.equal(calls[0].url, "/api/effectors/7");
  assert.equal(calls[0].opts.method, "PATCH");
  assert.equal(res.label, "New");
});

test("deleteEffector DELETEs /api/effectors/<id>", async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, async json() { return { ok: true }; } };
  };
  await deleteEffector(7, fetchFn);
  assert.equal(calls[0].url, "/api/effectors/7");
  assert.equal(calls[0].opts.method, "DELETE");
});

test("reconnectEffector POSTs /api/effectors/<id>/reconnect", async () => {
  const calls = [];
  const fetchFn = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: true, status: 200, async json() { return { id: 7 }; } };
  };
  await reconnectEffector(7, fetchFn);
  assert.equal(calls[0].url, "/api/effectors/7/reconnect");
  assert.equal(calls[0].opts.method, "POST");
});

test("createEffector throws on non-2xx response", async () => {
  const fetchFn = async () => ({ ok: false, status: 403, async json() { return {}; } });
  await assert.rejects(
    () => createEffector({ label: "X" }, fetchFn),
    /createEffector HTTP 403/,
  );
});

test("updateEffector throws on non-2xx response", async () => {
  const fetchFn = async () => ({ ok: false, status: 404, async json() { return {}; } });
  await assert.rejects(
    () => updateEffector(99, { label: "X" }, fetchFn),
    /updateEffector HTTP 404/,
  );
});

test("deleteEffector throws on non-2xx response", async () => {
  const fetchFn = async () => ({ ok: false, status: 403, async json() { return {}; } });
  await assert.rejects(
    () => deleteEffector(99, fetchFn),
    /deleteEffector HTTP 403/,
  );
});

test("reconnectEffector throws on non-2xx response", async () => {
  const fetchFn = async () => ({ ok: false, status: 400, async json() { return {}; } });
  await assert.rejects(
    () => reconnectEffector(99, fetchFn),
    /reconnectEffector HTTP 400/,
  );
});
