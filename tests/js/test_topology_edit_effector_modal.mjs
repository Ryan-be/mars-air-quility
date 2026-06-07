/**
 * Tests for the edit-effector modal
 * (static/js/topology/components/edit-effector-modal.mjs).
 *
 * renderEditEffectorModal({initial, onSave, onCancel, onDelete,
 *   onReconnect, isCreate, ownerDocument}) returns a DOM element
 * (.tp-modal-backdrop) that contains all form fields + buttons.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { renderEditEffectorModal } from
  "../../static/js/topology/components/edit-effector-modal.mjs";


function _newDom() {
  const dom = new JSDOM("<!doctype html><html><body></body></html>");
  global.document = dom.window.document;
  global.window = dom.window;
  return dom;
}

async function _flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}


test("renderEditEffectorModal: renders all editable fields for a hub fan", () => {
  const dom = _newDom();
  const modal = renderEditEffectorModal({
    initial: {
      id: 1, label: "Room Fan", effector_type: "fan", scope: "hub",
      kasa_host: "192.0.2.10", protocol: "kasa",
      is_enabled: 1, auto_mode: 1,
    },
    ownerDocument: dom.window.document,
  });
  assert.ok(modal.querySelector('[name="label"]'), "label field");
  assert.ok(modal.querySelector('[name="effector_type"]'), "effector_type field");
  assert.ok(modal.querySelector('[name="scope"]'), "scope field");
  assert.ok(modal.querySelector('[name="kasa_host"]'), "kasa_host field");
  assert.ok(modal.querySelector('[name="protocol"]'), "protocol field");
  assert.ok(modal.querySelector('[name="is_enabled"]'), "is_enabled field");
  assert.ok(modal.querySelector('[name="auto_mode"]'), "auto_mode field");
  dom.window.close();
});


test("renderEditEffectorModal: hides grow_unit_id row when scope is hub", () => {
  const dom = _newDom();
  const modal = renderEditEffectorModal({
    initial: {
      id: 1, label: "Fan", effector_type: "fan", scope: "hub",
      kasa_host: "192.0.2.10", protocol: "kasa", is_enabled: 1, auto_mode: 1,
    },
    ownerDocument: dom.window.document,
  });
  // The grow_unit_id row should be hidden when scope=hub
  const growRow = modal.querySelector(".tp-modal-grow-row");
  assert.ok(
    !growRow || growRow.style.display === "none" || growRow.hidden,
    "grow_unit_id row should be hidden for hub scope",
  );
  dom.window.close();
});


test("renderEditEffectorModal: shows grow_unit_id row when scope is grow_unit", () => {
  const dom = _newDom();
  const modal = renderEditEffectorModal({
    initial: {
      id: 2, label: "Grow Fan", effector_type: "generic", scope: "grow_unit",
      grow_unit_id: 3, kasa_host: "192.0.2.20", protocol: "kasa",
      is_enabled: 1, auto_mode: 0,
    },
    ownerDocument: dom.window.document,
  });
  const growRow = modal.querySelector(".tp-modal-grow-row");
  assert.ok(growRow, "grow_unit_id row must exist");
  // Must be visible when scope=grow_unit
  assert.ok(
    growRow.style.display !== "none" && !growRow.hidden,
    "grow_unit_id row should be visible for grow_unit scope",
  );
  dom.window.close();
});


test("renderEditEffectorModal: Save fires onSave with the changed values", async () => {
  const dom = _newDom();
  const saved = [];
  const modal = renderEditEffectorModal({
    initial: {
      id: 1, label: "Fan", effector_type: "fan", scope: "hub",
      kasa_host: "192.0.2.10", protocol: "kasa", is_enabled: 1, auto_mode: 1,
    },
    onSave: async (patch) => { saved.push(patch); },
    ownerDocument: dom.window.document,
  });
  // Change the label
  const labelIn = modal.querySelector('[name="label"]');
  labelIn.value = "Renamed Fan";
  // Click Save
  const saveBtn = modal.querySelector('[data-action="save"]');
  assert.ok(saveBtn, "Save button must exist");
  saveBtn.click();
  await _flush();
  assert.equal(saved.length, 1, "onSave should be called once");
  assert.equal(saved[0].label, "Renamed Fan", "patch should include updated label");
  dom.window.close();
});


test("renderEditEffectorModal: validation error from onSave is displayed inline", async () => {
  const dom = _newDom();
  const modal = renderEditEffectorModal({
    initial: {
      id: 1, label: "Fan", effector_type: "fan", scope: "hub",
      kasa_host: "192.0.2.10", protocol: "kasa", is_enabled: 1, auto_mode: 1,
    },
    onSave: async () => {
      const err = new Error("Validation failed");
      err.fields = { kasa_host: "duplicate host" };
      throw err;
    },
    ownerDocument: dom.window.document,
  });
  const saveBtn = modal.querySelector('[data-action="save"]');
  saveBtn.click();
  await _flush();
  // The modal should still be in the DOM
  const errorEl = modal.querySelector(".tp-modal-field-error[data-field='kasa_host']");
  assert.ok(errorEl, "inline error for kasa_host field must appear");
  assert.ok(
    errorEl.textContent.includes("duplicate"),
    `error text should mention 'duplicate'; got: ${errorEl.textContent}`,
  );
  dom.window.close();
});


test("renderEditEffectorModal: Cancel fires onCancel", () => {
  const dom = _newDom();
  const cancelled = [];
  const modal = renderEditEffectorModal({
    initial: {
      id: 1, label: "Fan", effector_type: "fan", scope: "hub",
      kasa_host: "192.0.2.10", protocol: "kasa", is_enabled: 1, auto_mode: 1,
    },
    onCancel: () => cancelled.push(true),
    ownerDocument: dom.window.document,
  });
  const cancelBtn = modal.querySelector('[data-action="cancel"]');
  assert.ok(cancelBtn, "Cancel button must exist");
  cancelBtn.click();
  assert.equal(cancelled.length, 1, "onCancel must fire on Cancel click");
  dom.window.close();
});
