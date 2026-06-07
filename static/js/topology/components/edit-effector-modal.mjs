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

// ── Shared form builder ───────────────────────────────────────────────────
//
// Both `renderEditEffectorModal` (kept for backward-compat / tests) and
// `renderEditEffectorPanel` (the AstroUX sidebar-inline variant) delegate to
// this shared builder so the form logic lives in exactly one place.
//
// Returns { root, getValues, showFieldError, clearErrors, saveBtn }.
// `root` is the outermost element the caller should mount.

function _buildForm({
  doc,
  initial,
  onSave,
  onCancel,
  onDelete,
  onReconnect,
  isCreate,
  rootClassName,
  headClassName,
  bodyClassName,
  footClassName,
  titleEl,   // pre-built header element (caller owns layout)
  saveBtnText,
}) {
  const root = doc.createElement("div");
  root.className = rootClassName;

  root.appendChild(titleEl);

  // ── body ──────────────────────────────────────────────────────────────
  const body = doc.createElement("div");
  body.className = bodyClassName;
  root.appendChild(body);

  // Per-field error span registry: fieldName → <span>
  const fieldErrors = {};

  function _field(labelText, inputEl) {
    const wrap = doc.createElement("div");
    wrap.className = "tp-ef-field";
    const lbl = doc.createElement("label");
    lbl.className = "tp-ef-label";
    lbl.textContent = labelText;
    wrap.appendChild(lbl);
    wrap.appendChild(inputEl);
    const errSpan = doc.createElement("span");
    errSpan.className = "tp-modal-field-error";
    errSpan.dataset.field = inputEl.name || "";
    errSpan.hidden = true;
    wrap.appendChild(errSpan);
    if (inputEl.name) fieldErrors[inputEl.name] = errSpan;
    return wrap;
  }

  function showFieldError(name, msg) {
    const el = fieldErrors[name];
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
  }

  function clearErrors() {
    for (const el of Object.values(fieldErrors)) {
      el.textContent = "";
      el.hidden = true;
    }
  }

  // ── label ─────────────────────────────────────────────────────────────
  const labelIn = doc.createElement("input");
  labelIn.type = "text";
  labelIn.name = "label";
  labelIn.className = "tp-ef-input";
  labelIn.value = initial.label || "";
  body.appendChild(_field("Label", labelIn));

  // ── effector_type ─────────────────────────────────────────────────────
  const typeSelect = doc.createElement("select");
  typeSelect.name = "effector_type";
  typeSelect.className = "tp-ef-select";
  for (const [val, txt] of EFFECTOR_TYPE_OPTIONS) {
    const opt = doc.createElement("option");
    opt.value = val;
    opt.textContent = txt;
    if (val === (initial.effector_type || "fan")) opt.selected = true;
    typeSelect.appendChild(opt);
  }
  body.appendChild(_field("Type", typeSelect));

  // ── scope radios ──────────────────────────────────────────────────────
  const scopeWrap = doc.createElement("div");
  scopeWrap.className = "tp-ef-field";
  const scopeLbl = doc.createElement("span");
  scopeLbl.className = "tp-ef-label";
  scopeLbl.textContent = "Scope";
  scopeWrap.appendChild(scopeLbl);

  const scopeRadioWrap = doc.createElement("div");
  scopeRadioWrap.className = "tp-ef-radio-group";

  const hubR = doc.createElement("input");
  hubR.type = "radio";
  hubR.name = "scope";
  hubR.value = "hub";
  hubR.checked = (initial.scope || "hub") === "hub";
  const hubLabel = doc.createElement("label");
  hubLabel.className = "tp-ef-radio-label";
  hubLabel.appendChild(hubR);
  hubLabel.appendChild(doc.createTextNode(" Hub"));
  scopeRadioWrap.appendChild(hubLabel);

  const growR = doc.createElement("input");
  growR.type = "radio";
  growR.name = "scope";
  growR.value = "grow_unit";
  growR.checked = initial.scope === "grow_unit";
  const growLabel = doc.createElement("label");
  growLabel.className = "tp-ef-radio-label";
  growLabel.appendChild(growR);
  growLabel.appendChild(doc.createTextNode(" Grow unit"));
  scopeRadioWrap.appendChild(growLabel);

  scopeWrap.appendChild(scopeRadioWrap);
  const scopeErrSpan = doc.createElement("span");
  scopeErrSpan.className = "tp-modal-field-error";
  scopeErrSpan.dataset.field = "scope";
  scopeErrSpan.hidden = true;
  fieldErrors["scope"] = scopeErrSpan;
  scopeWrap.appendChild(scopeErrSpan);
  body.appendChild(scopeWrap);

  // ── grow_unit_id (conditional) ────────────────────────────────────────
  const growRow = doc.createElement("div");
  growRow.className = "tp-modal-grow-row";

  const growSel = doc.createElement("select");
  growSel.name = "grow_unit_id";
  growSel.className = "tp-ef-select";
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
    growRow.style.display = growR.checked ? "" : "none";
    growRow.hidden = !growR.checked;
  }
  _refreshGrowRowVisibility();
  hubR.addEventListener("change", _refreshGrowRowVisibility);
  growR.addEventListener("change", _refreshGrowRowVisibility);

  // ── kasa_host ─────────────────────────────────────────────────────────
  const hostIn = doc.createElement("input");
  hostIn.type = "text";
  hostIn.name = "kasa_host";
  hostIn.className = "tp-ef-input";
  hostIn.value = initial.kasa_host || "";
  body.appendChild(_field("Kasa host / IP", hostIn));

  // ── protocol ──────────────────────────────────────────────────────────
  const protocolSel = doc.createElement("select");
  protocolSel.name = "protocol";
  protocolSel.className = "tp-ef-select";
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
  enabledIn.className = "tp-ef-checkbox";
  enabledIn.checked = !!initial.is_enabled;
  body.appendChild(_field("Enabled", enabledIn));

  // ── auto_mode ─────────────────────────────────────────────────────────
  const autoIn = doc.createElement("input");
  autoIn.type = "checkbox";
  autoIn.name = "auto_mode";
  autoIn.className = "tp-ef-checkbox";
  autoIn.checked = !!initial.auto_mode;
  body.appendChild(_field("Auto mode", autoIn));

  // ── foot ──────────────────────────────────────────────────────────────
  const foot = doc.createElement("div");
  foot.className = footClassName;
  root.appendChild(foot);

  // Save (primary)
  const saveBtn = doc.createElement("button");
  saveBtn.type = "button";
  saveBtn.dataset.action = "save";
  saveBtn.className = "tp-ef-btn-primary";
  saveBtn.textContent = saveBtnText;
  saveBtn.addEventListener("click", async () => {
    clearErrors();
    const scope = growR.checked ? "grow_unit" : "hub";
    const values = {
      label:         labelIn.value.trim(),
      effector_type: typeSelect.value,
      scope,
      grow_unit_id:  scope === "grow_unit" && growSel.value
        ? parseInt(growSel.value, 10) : null,
      kasa_host:     hostIn.value.trim(),
      protocol:      protocolSel.value,
      is_enabled:    enabledIn.checked ? 1 : 0,
      auto_mode:     autoIn.checked   ? 1 : 0,
    };
    saveBtn.disabled = true;
    try {
      if (typeof onSave === "function") await onSave(values);
      if (typeof onCancel === "function") onCancel();
    } catch (err) {
      if (err && err.fields) {
        for (const [name, msg] of Object.entries(err.fields)) {
          showFieldError(name, msg);
        }
      }
    } finally {
      saveBtn.disabled = false;
    }
  });
  foot.appendChild(saveBtn);

  // Cancel
  const cancelBtn = doc.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.dataset.action = "cancel";
  cancelBtn.className = "tp-ef-btn-ghost";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () =>
    typeof onCancel === "function" && onCancel());
  foot.appendChild(cancelBtn);

  // Reconnect (optional)
  if (typeof onReconnect === "function") {
    const reconBtn = doc.createElement("button");
    reconBtn.type = "button";
    reconBtn.dataset.action = "reconnect";
    reconBtn.className = "tp-ef-btn-ghost";
    reconBtn.textContent = "Reconnect";
    reconBtn.addEventListener("click", () => onReconnect());
    foot.appendChild(reconBtn);
  }

  // Delete (optional, hidden in create mode) — danger zone at the bottom
  if (!isCreate && typeof onDelete === "function") {
    const dangerZone = doc.createElement("div");
    dangerZone.className = "tp-danger-zone";
    const delBtn = doc.createElement("button");
    delBtn.type = "button";
    delBtn.dataset.action = "delete";
    delBtn.className = "tp-delete-effector-btn";
    delBtn.textContent = "Delete effector";
    delBtn.addEventListener("click", () => {
      const win = doc.defaultView
        || (typeof globalThis !== "undefined" ? globalThis : undefined);
      const confirmFn = (win && typeof win.confirm === "function")
        ? win.confirm.bind(win)
        : () => true;
      if (confirmFn("Delete this effector?")) onDelete();
    });
    dangerZone.appendChild(delBtn);
    foot.appendChild(dangerZone);
  }

  return { root, showFieldError, clearErrors, saveBtn };
}


/**
 * renderEditEffectorPanel — the AstroUX-native variant.
 *
 * Returns an `<aside class="tp-sidepanel">` element that the page boot
 * mounts directly into `#tp-sidepanel-host`, replacing the view-mode
 * side panel.  The edit form occupies the full sidebar width using the
 * same dark surface and section vocabulary as the rest of the panel.
 *
 * This is the correct surface for editing in MLSS — the sidebar IS the
 * edit surface; there is no floating overlay.
 *
 * @param {object} opts — same signature as renderEditEffectorModal.
 * @returns {HTMLElement} The aside element (ready to be mounted as the
 *   sole child of #tp-sidepanel-host).
 */
export function renderEditEffectorPanel({
  initial = {},
  onSave,
  onCancel,
  onDelete,
  onReconnect,
  isCreate = false,
  ownerDocument,
} = {}) {
  const doc = ownerDocument || document;
  const label = initial.label || (isCreate ? "New effector" : "Effector");

  // ── panel shell — mirrors the view-mode aside structure ───────────────
  const aside = doc.createElement("aside");
  aside.className = "tp-sidepanel";

  // ── head — back arrow + title ─────────────────────────────────────────
  const head = doc.createElement("header");
  head.className = "tp-sidepanel-head";

  const backBtn = doc.createElement("button");
  backBtn.type = "button";
  backBtn.className = "tp-sidepanel-close";
  backBtn.setAttribute("aria-label", "Back");
  backBtn.textContent = "←";
  backBtn.addEventListener("click", () =>
    typeof onCancel === "function" && onCancel());
  head.appendChild(backBtn);

  const titlebox = doc.createElement("div");
  titlebox.className = "tp-sidepanel-titlebox";
  const titleEl = doc.createElement("div");
  titleEl.className = "tp-sidepanel-title";
  titleEl.textContent = isCreate ? "Add effector" : label;
  const subEl = doc.createElement("div");
  subEl.className = "tp-sidepanel-sub";
  subEl.textContent = isCreate ? "New" : "Editing";
  titlebox.appendChild(titleEl);
  titlebox.appendChild(subEl);
  head.appendChild(titlebox);
  aside.appendChild(head);

  // ── form section wrapper ──────────────────────────────────────────────
  const formSection = doc.createElement("div");
  formSection.className = "tp-sidepanel-body";

  // Build the form using the shared builder.
  // `titleEl` is already mounted inside the aside head above — we pass a
  // dummy empty element as the title placeholder so _buildForm doesn't
  // add a second heading.
  const placeholder = doc.createElement("span");
  const { root: formRoot } = _buildForm({
    doc,
    initial,
    onSave,
    onCancel,
    onDelete,
    onReconnect,
    isCreate,
    rootClassName:  "tp-ef-form",
    headClassName:  "",
    bodyClassName:  "tp-ef-body",
    footClassName:  "tp-ef-foot",
    titleEl:        placeholder,
    saveBtnText:    isCreate ? "Add effector" : "Save",
  });

  formSection.appendChild(formRoot);
  aside.appendChild(formSection);

  return aside;
}


/**
 * renderEditEffectorModal — legacy backdrop variant.
 *
 * Kept for existing tests and for any future "add effector" flow that
 * genuinely needs a dialog (e.g. triggered from a toolbar button with
 * no active sidebar).  For editing an existing effector from the side
 * panel, use renderEditEffectorPanel instead.
 *
 * @deprecated For sidebar-edit use renderEditEffectorPanel.
 */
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

  const backdrop = doc.createElement("div");
  backdrop.className = "tp-modal-backdrop";

  const modal = doc.createElement("div");
  modal.className = "tp-modal";
  backdrop.appendChild(modal);

  // Head inside the modal wrapper
  const head = doc.createElement("div");
  head.className = "tp-modal-head";
  const titleEl = doc.createElement("h3");
  titleEl.className = "tp-modal-title";
  titleEl.textContent = isCreate ? "Add effector" : "Edit effector";
  head.appendChild(titleEl);
  const closeBtn = doc.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "tp-modal-close";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.textContent = "×";
  closeBtn.addEventListener("click", () =>
    typeof onCancel === "function" && onCancel());
  head.appendChild(closeBtn);

  const { root: formRoot } = _buildForm({
    doc,
    initial,
    onSave,
    onCancel,
    onDelete,
    onReconnect,
    isCreate,
    rootClassName: "tp-modal-form",
    headClassName: "tp-modal-head",
    bodyClassName: "tp-modal-body",
    footClassName: "tp-modal-foot",
    titleEl:       head,
    saveBtnText:   isCreate ? "Add effector" : "Save",
  });

  modal.appendChild(formRoot);

  return backdrop;
}
