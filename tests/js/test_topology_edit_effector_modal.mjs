/**
 * Tests for the edit-effector modal
 * (static/js/topology/components/edit-effector-modal.mjs).
 *
 * renderEditEffectorModal({initial, onSave, onCancel, onDelete,
 *   onReconnect, isCreate, ownerDocument}) returns a DOM element
 * (.tp-modal-backdrop) that contains all form fields + buttons.
 *
 * Task 14 adds integration tests that boot the full page, open the modal
 * via the side-panel Edit button, and assert the PATCH call + close
 * behaviour.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

import { renderEditEffectorModal } from
  "../../static/js/topology/components/edit-effector-modal.mjs";
import { boot } from "../../static/js/topology/page.mjs";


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


// ─── Task 14 integration helpers ──────────────────────────────────────────

/** Full-page DOM with tp-* host elements and admin role. */
function _bootDom() {
  const dom = new JSDOM(
    `<!doctype html><html><body data-role="admin">
      <section class="tp-app" id="tp-app" data-role="admin">
        <header id="tp-topbar-host"></header>
        <div    id="tp-graph-host"></div>
        <footer id="tp-statusbar-host"></footer>
        <aside  id="tp-sidepanel-host" class="hidden"></aside>
      </section>
    </body></html>`,
  );
  global.document = dom.window.document;
  global.window = dom.window;
  return dom;
}

/** Base topology snapshot used in integration tests. */
function _topology() {
  return {
    hub: { id: "hub", kind: "hub", label: "MLSS Hub", sensors: {} },
    grows: [],
    effectors: [{
      id: "effector:7", kind: "effector", parent: "hub",
      label: "Room fan", effector_type: "fan", mode: "auto",
      current_state: "off", is_enabled: 1, protocol: "kasa",
    }],
    layout: {},
  };
}

/**
 * Build a fetchFn that returns the base topology for GET requests and
 * delegates PATCH to `onPatch` if provided.
 */
function _multiFetch({ onPatch } = {}) {
  return async (url, opts = {}) => {
    if (opts.method === "PATCH" && onPatch) {
      return onPatch(url, opts);
    }
    return {
      ok: true, status: 200,
      async json() { return _topology(); },
    };
  };
}

/**
 * Boot the page, click the effector node to open the side panel, then
 * click the Edit button.  The sidebar switches to edit-mode; returns the
 * .tp-ef-form element that is now mounted inside the sidepanel host.
 */
async function _bootAndOpenModal(dom, fetchFn) {
  await boot({ fetchFn });
  const doc = dom.window.document;

  // Select the effector node → side panel opens with admin controls.
  const nodeEl = doc.querySelector(".tp-node[data-node-id='effector:7']");
  nodeEl.dispatchEvent(new dom.window.MouseEvent("mousedown", {
    bubbles: true, button: 0, clientX: 0, clientY: 0,
  }));
  dom.window.dispatchEvent(new dom.window.MouseEvent("mouseup", {
    bubbles: true, button: 0, clientX: 0, clientY: 0,
  }));

  // Click the Edit button in the admin section.
  const editBtn = doc.querySelector("[data-action='edit-effector']");
  editBtn.click();

  // The edit panel is now inline in the sidepanel host — return the form.
  return doc.querySelector(".tp-ef-form");
}

/** Flush the micro-task queue (8 rounds covers async chains). */
async function _flush14() {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}


// ─── Task 14 integration tests ────────────────────────────────────────────

test("Task 14: modal Save calls PATCH /api/effectors/<id> and closes modal on success",
  async () => {
    const dom = _bootDom();
    const patchCalls = [];

    const fetchFn = _multiFetch({
      onPatch: async (url, opts) => {
        patchCalls.push({ url, body: JSON.parse(opts.body) });
        return {
          ok: true, status: 200,
          async json() { return { id: 7, label: "Renamed" }; },
        };
      },
    });

    const editForm = await _bootAndOpenModal(dom, fetchFn);
    assert.ok(editForm, "edit form opens inside sidebar after Edit click");

    // Change the label field.
    const labelIn = editForm.querySelector('[name="label"]');
    assert.ok(labelIn, "edit form has label input");
    labelIn.value = "Renamed";

    // Click Save.
    editForm.querySelector('[data-action="save"]').click();
    await _flush14();

    assert.equal(patchCalls.length, 1, "PATCH called exactly once");
    assert.ok(
      patchCalls[0].url.includes("/api/effectors/7"),
      `PATCH URL should include effector id; got: ${patchCalls[0].url}`,
    );
    // After save, sidepanel should revert to view mode (no edit form).
    assert.equal(
      dom.window.document.querySelector(".tp-ef-form"), null,
      "edit form removed from sidebar after successful save",
    );

    dom.window.close();
  },
);


test("Task 14: modal Save with 422 validation error keeps modal open and shows inline error",
  async () => {
    const dom = _bootDom();

    const fetchFn = _multiFetch({
      onPatch: async () => ({
        ok: false, status: 422,
        async json() {
          return { fields: { kasa_host: "duplicate host" } };
        },
      }),
    });

    const editForm = await _bootAndOpenModal(dom, fetchFn);
    assert.ok(editForm, "edit form opens inside sidebar after Edit click");

    editForm.querySelector('[data-action="save"]').click();
    await _flush14();

    // Edit form must still be in the sidebar (save failed).
    assert.ok(
      dom.window.document.querySelector(".tp-ef-form"),
      "edit form stays open when save returns a validation error",
    );

    // Inline field error must appear.
    const errEl = editForm.querySelector(
      ".tp-modal-field-error[data-field='kasa_host']",
    );
    assert.ok(errEl, "inline field error element rendered for kasa_host");
    assert.ok(
      errEl.textContent.includes("duplicate"),
      `error text should mention 'duplicate'; got: "${errEl.textContent}"`,
    );

    dom.window.close();
  },
);


test("Task 14: after modal Save, SSE device_updated re-renders the effector card",
  async () => {
    const dom = _bootDom();

    // Capture the FakeEventSource so we can dispatch SSE events later.
    const instances = [];
    class FakeEventSource {
      constructor(url) {
        this.url = url; this.listeners = {};
        this.onerror = null; this.onopen = null; this.closed = false;
        instances.push(this);
      }
      addEventListener(name, fn) { this.listeners[name] = fn; }
      close() { this.closed = true; }
      dispatch(name, payload) {
        const fn = this.listeners[name];
        if (fn) fn({ data: JSON.stringify(payload) });
      }
    }
    global.EventSource = FakeEventSource;

    const fetchFn = _multiFetch({
      onPatch: async () => ({
        ok: true, status: 200,
        async json() {
          return {
            id: 7, label: "Room fan", effector_type: "fan",
            mode: "auto", current_state: "off", is_enabled: 1,
            protocol: "kasa", kasa_host: "192.0.2.99", parent: "hub",
          };
        },
      }),
    });

    const editForm = await _bootAndOpenModal(dom, fetchFn);
    assert.ok(editForm, "edit form opens inside sidebar after Edit click");

    // Save → sidebar returns to view mode.
    editForm.querySelector('[data-action="save"]').click();
    await _flush14();
    assert.equal(
      dom.window.document.querySelector(".tp-ef-form"), null,
      "edit form removed from sidebar after save",
    );

    // Server pushes device_updated SSE.
    assert.ok(instances.length > 0, "EventSource was constructed");
    instances[0].dispatch("device_updated", {
      id: 7, kind: "effector", parent: "hub",
      label: "Room fan", effector_type: "fan", mode: "auto",
      current_state: "off", is_enabled: 1, protocol: "kasa",
      kasa_host: "192.0.2.99",
    });
    await _flush14();

    // The effector card should still be present in the graph (re-rendered).
    const card = dom.window.document.querySelector(
      ".tp-node[data-node-id='effector:7']",
    );
    assert.ok(card, "effector card still present after SSE device_updated");

    dom.window.close();
  },
);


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
