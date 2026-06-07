/**
 * Edit-effector modal (dynamic-effector-config Task 12).
 *
 * Renders a backdrop+modal form for editing or creating an effector.
 * Returns the backdrop DOM element directly (caller mounts + unmounts it).
 *
 * @param {object} opts
 * @param {object} [opts.initial={}]  Current row values to pre-fill.
 * @param {Function} [opts.onSave]  async (values) => void. Throw with
 *   err.fields = {name: msg} to surface per-field errors.
 * @param {Function} [opts.onCancel]  Called on Cancel or successful Save.
 * @param {Function} [opts.onDelete]  Called after Delete confirm. Omit to
 *   hide the Delete button.
 * @param {Function} [opts.onReconnect]  Called on Reconnect. Omit to hide
 *   the Reconnect button.
 * @param {boolean} [opts.isCreate=false]  Title says "Add" instead of "Edit".
 * @param {Document} [opts.ownerDocument=document]
 * @returns {HTMLElement} The .tp-modal-backdrop element.
 */

const EFFECTOR_TYPE_OPTIONS = [
  ["fan", "Fan"],
  ["fan_carbon_filter", "Fan + carbon filter"],
  ["circulation_fan", "Circulation fan"],
  ["ac", "AC"],
  ["whole_room_heater", "Heater (room)"],
  ["humidifier", "Humidifier"],
  ["dehumidifier", "Dehumidifier"],
  ["light_supplementary", "Supplementary light"],
  ["heat_pad", "Heat pad"],
  ["generic", "Generic plug"],
  ["co2_injector", "CO₂ injector"],
];

const PROTOCOL_OPTIONS = [
  ["kasa", "Kasa (TP-Link)"],
  ["tasmota", "Tasmota"],
];

export function renderEditEffectorModal({
  initial = {},
  onSave,
  onCancel,
  onDelete,
  onReconnect,
  isCreate = false,
  ownerDocument,
} = {}) {
  const doc = ownerDocument || document;

  // ── backdrop ──────────────────────────────────────────────────────────
  const backdrop = doc.createElement("div");
  backdrop.className = "tp-modal-backdrop";

  const modal = doc.createElement("div");
  modal.className = "tp-modal";
  backdrop.appendChild(modal);

  // ── head ──────────────────────────────────────────────────────────────
  const head = doc.createElement("div");
  head.className = "tp-modal-head";
  const title = doc.createElement("h3");
  title.className = "tp-modal-title";
  title.textContent = isCreate ? "Add effector" : "Edit effector";
  head.appendChild(title);
  const closeBtn = doc.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "tp-modal-close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () => typeof onCancel === "function" && onCancel());
  head.appendChild(closeBtn);
  modal.appendChild(head);

  // ── body ──────────────────────────────────────────────────────────────
  const body = doc.createElement("div");
  body.className = "tp-modal-body";
  modal.appendChild(body);

  // Per-field error span registry: fieldName → <span>
  const fieldErrors = {};

  function _field(labelText, inputEl) {
    const wrap = doc.createElement("div");
    wrap.className = "tp-modal-field";
    const lbl = doc.createElement("label");
    lbl.textContent = labelText + " ";
    lbl.appendChild(inputEl);
    wrap.appendChild(lbl);
    const errSpan = doc.createElement("span");
    errSpan.className = "tp-modal-field-error";
    errSpan.dataset.field = inputEl.name || "";
    errSpan.style.display = "none";
    errSpan.style.color = "red";
    wrap.appendChild(errSpan);
    if (inputEl.name) fieldErrors[inputEl.name] = errSpan;
    return wrap;
  }

  function _showFieldError(name, msg) {
    const el = fieldErrors[name];
    if (!el) return;
    el.textContent = msg;
    el.style.display = "";
  }

  function _clearErrors() {
    for (const el of Object.values(fieldErrors)) {
      el.textContent = "";
      el.style.display = "none";
    }
  }

  // ── label ─────────────────────────────────────────────────────────────
  const labelIn = doc.createElement("input");
  labelIn.type = "text";
  labelIn.name = "label";
  labelIn.value = initial.label || "";
  body.appendChild(_field("Label", labelIn));

  // ── effector_type ─────────────────────────────────────────────────────
  const typeSelect = doc.createElement("select");
  typeSelect.name = "effector_type";
  for (const [val, txt] of EFFECTOR_TYPE_OPTIONS) {
    const opt = doc.createElement("option");
    opt.value = val;
    opt.textContent = txt;
    if (val === (initial.effector_type || "fan")) opt.selected = true;
    typeSelect.appendChild(opt);
  }
  body.appendChild(_field("Type", typeSelect));

  // ── scope radios ──────────────────────────────────────────────────────
  // Radios are grouped under name="scope". Both inputs carry name="scope"
  // so querySelector('[name="scope"]') resolves to at least one node.
  const scopeWrap = doc.createElement("div");
  scopeWrap.className = "tp-modal-field";

  const scopeLbl = doc.createElement("span");
  scopeLbl.textContent = "Scope ";
  scopeWrap.appendChild(scopeLbl);

  const hubR = doc.createElement("input");
  hubR.type = "radio";
  hubR.name = "scope";
  hubR.value = "hub";
  hubR.checked = (initial.scope || "hub") === "hub";
  const hubLabel = doc.createElement("label");
  hubLabel.appendChild(hubR);
  hubLabel.appendChild(doc.createTextNode(" Hub"));
  scopeWrap.appendChild(hubLabel);

  const growR = doc.createElement("input");
  growR.type = "radio";
  growR.name = "scope";
  growR.value = "grow_unit";
  growR.checked = initial.scope === "grow_unit";
  const growLabel = doc.createElement("label");
  growLabel.appendChild(growR);
  growLabel.appendChild(doc.createTextNode(" Grow unit"));
  scopeWrap.appendChild(growLabel);

  // Error slot for scope field
  const scopeErrSpan = doc.createElement("span");
  scopeErrSpan.className = "tp-modal-field-error";
  scopeErrSpan.dataset.field = "scope";
  scopeErrSpan.style.display = "none";
  fieldErrors["scope"] = scopeErrSpan;
  scopeWrap.appendChild(scopeErrSpan);
  body.appendChild(scopeWrap);

  // ── grow_unit_id (conditional) ────────────────────────────────────────
  const growRow = doc.createElement("div");
  growRow.className = "tp-modal-grow-row";

  const growSel = doc.createElement("select");
  growSel.name = "grow_unit_id";
  // Pre-populate with the initial value as a placeholder option
  // (no async fetch — caller can supply full list via initial.grow_units)
  if (initial.grow_unit_id) {
    const opt = doc.createElement("option");
    opt.value = String(initial.grow_unit_id);
    opt.textContent = `Unit ${initial.grow_unit_id}`;
    opt.selected = true;
    growSel.appendChild(opt);
  }
  growRow.appendChild(_field("Grow unit", growSel));
  body.appendChild(growRow);

  function _refreshGrowRowVisibility() {
    if (growR.checked) {
      growRow.style.display = "";
      growRow.hidden = false;
    } else {
      growRow.style.display = "none";
      growRow.hidden = true;
    }
  }
  _refreshGrowRowVisibility();
  hubR.addEventListener("change", _refreshGrowRowVisibility);
  growR.addEventListener("change", _refreshGrowRowVisibility);

  // ── kasa_host ─────────────────────────────────────────────────────────
  const hostIn = doc.createElement("input");
  hostIn.type = "text";
  hostIn.name = "kasa_host";
  hostIn.value = initial.kasa_host || "";
  body.appendChild(_field("Kasa host/IP", hostIn));

  // ── protocol ──────────────────────────────────────────────────────────
  const protocolSel = doc.createElement("select");
  protocolSel.name = "protocol";
  for (const [val, txt] of PROTOCOL_OPTIONS) {
    const opt = doc.createElement("option");
    opt.value = val;
    opt.textContent = txt;
    if (val === (initial.protocol || "kasa")) opt.selected = true;
    protocolSel.appendChild(opt);
  }
  body.appendChild(_field("Protocol", protocolSel));

  // ── is_enabled ────────────────────────────────────────────────────────
  const enabledIn = doc.createElement("input");
  enabledIn.type = "checkbox";
  enabledIn.name = "is_enabled";
  enabledIn.checked = !!initial.is_enabled;
  body.appendChild(_field("Enabled", enabledIn));

  // ── auto_mode ─────────────────────────────────────────────────────────
  const autoIn = doc.createElement("input");
  autoIn.type = "checkbox";
  autoIn.name = "auto_mode";
  autoIn.checked = !!initial.auto_mode;
  body.appendChild(_field("Auto mode", autoIn));

  // ── foot ──────────────────────────────────────────────────────────────
  const foot = doc.createElement("div");
  foot.className = "tp-modal-foot";
  modal.appendChild(foot);

  // Cancel
  const cancelBtn = doc.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.dataset.action = "cancel";
  cancelBtn.className = "tp-modal-cancel";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () => typeof onCancel === "function" && onCancel());
  foot.appendChild(cancelBtn);

  // Reconnect (optional)
  if (typeof onReconnect === "function") {
    const reconBtn = doc.createElement("button");
    reconBtn.type = "button";
    reconBtn.dataset.action = "reconnect";
    reconBtn.className = "tp-modal-reconnect";
    reconBtn.textContent = "Reconnect";
    reconBtn.addEventListener("click", () => onReconnect());
    foot.appendChild(reconBtn);
  }

  // Delete (optional, hidden in create mode)
  if (!isCreate && typeof onDelete === "function") {
    const delBtn = doc.createElement("button");
    delBtn.type = "button";
    delBtn.dataset.action = "delete";
    delBtn.className = "tp-modal-danger";
    delBtn.textContent = "Delete";
    delBtn.addEventListener("click", () => {
      const win = doc.defaultView || (typeof globalThis !== "undefined" ? globalThis : undefined);
      const confirmFn = (win && typeof win.confirm === "function")
        ? win.confirm.bind(win)
        : () => true;
      if (confirmFn("Delete this effector?")) onDelete();
    });
    foot.appendChild(delBtn);
  }

  // Save
  const saveBtn = doc.createElement("button");
  saveBtn.type = "button";
  saveBtn.dataset.action = "save";
  saveBtn.className = "tp-modal-primary";
  saveBtn.textContent = isCreate ? "Add effector" : "Save";
  saveBtn.addEventListener("click", async () => {
    _clearErrors();
    const scope = growR.checked ? "grow_unit" : "hub";
    const values = {
      label: labelIn.value.trim(),
      effector_type: typeSelect.value,
      scope,
      grow_unit_id: scope === "grow_unit" && growSel.value
        ? parseInt(growSel.value, 10) : null,
      kasa_host: hostIn.value.trim(),
      protocol: protocolSel.value,
      is_enabled: enabledIn.checked ? 1 : 0,
      auto_mode: autoIn.checked ? 1 : 0,
    };
    saveBtn.disabled = true;
    try {
      if (typeof onSave === "function") await onSave(values);
      // Successful save — close the modal
      if (typeof onCancel === "function") onCancel();
    } catch (err) {
      if (err && err.fields) {
        for (const [name, msg] of Object.entries(err.fields)) {
          _showFieldError(name, msg);
        }
      }
    } finally {
      saveBtn.disabled = false;
    }
  });
  foot.appendChild(saveBtn);

  return backdrop;
}
