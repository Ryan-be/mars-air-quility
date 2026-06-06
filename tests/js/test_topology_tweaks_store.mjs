/**
 * Tests for the Tweaks localStorage helper (Task G).
 *
 * The store module is intentionally tiny — load + save merged with
 * TWEAK_DEFAULTS, defensive against jsdom's missing localStorage and
 * quota / parse errors. These tests verify each of those failure
 * modes degrades to defaults rather than throwing.
 *
 * Mocking strategy: each test stamps a fresh `globalThis.window` with
 * a tiny localStorage shim — JSDOM's stock localStorage works fine but
 * we want full control over the failure modes (corrupt JSON, missing
 * shim, throwing setItem) which jsdom doesn't simulate.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  loadTweaks, saveTweaks, TWEAKS_STORAGE_KEY,
} from "../../static/js/topology/tweaks-store.mjs";
import { TWEAK_DEFAULTS } from
  "../../static/js/topology/components/tweaks-panel.mjs";


/**
 * Build a fresh in-memory localStorage shim and stamp it as
 * `globalThis.window.localStorage`. Returns the shim so tests can
 * inspect or mutate `.storage` directly.
 */
function _mockLocalStorage() {
  const ls = {
    storage: Object.create(null),
    getItem(key) {
      return Object.prototype.hasOwnProperty.call(this.storage, key)
        ? this.storage[key]
        : null;
    },
    setItem(key, value) { this.storage[key] = String(value); },
    removeItem(key) { delete this.storage[key]; },
    clear() { this.storage = Object.create(null); },
  };
  globalThis.window = { localStorage: ls };
  return ls;
}


function _clearWindow() {
  delete globalThis.window;
}


test("loadTweaks: empty localStorage returns the defaults", () => {
  _mockLocalStorage();
  try {
    const t = loadTweaks();
    assert.deepEqual(t, TWEAK_DEFAULTS,
      "empty store → fresh defaults");
    // Returned object is a fresh copy — mutating it shouldn't taint
    // the shared TWEAK_DEFAULTS export.
    t.edgeStyle = "straight";
    assert.equal(TWEAK_DEFAULTS.edgeStyle, "bezier",
      "TWEAK_DEFAULTS is not mutated by mutating the returned dict");
  } finally {
    _clearWindow();
  }
});


test("loadTweaks: after saveTweaks → returns the persisted values merged with defaults", () => {
  _mockLocalStorage();
  try {
    const override = { ...TWEAK_DEFAULTS, edgeStyle: "ortho", showLegend: false };
    saveTweaks(override);
    const loaded = loadTweaks();
    assert.equal(loaded.edgeStyle, "ortho",
      "saved edgeStyle reflected on load");
    assert.equal(loaded.showLegend, false,
      "saved showLegend reflected on load");
    // Untouched defaults survive.
    assert.equal(loaded.density, TWEAK_DEFAULTS.density);
    assert.equal(loaded.nodeStyle, TWEAK_DEFAULTS.nodeStyle);
  } finally {
    _clearWindow();
  }
});


test("loadTweaks: corrupt JSON in localStorage returns defaults (no throw)", () => {
  const ls = _mockLocalStorage();
  try {
    // Stuff non-JSON straight into the store.
    ls.storage[TWEAKS_STORAGE_KEY] = "{not valid json";
    const t = loadTweaks();
    assert.deepEqual(t, TWEAK_DEFAULTS,
      "corrupt JSON falls back to defaults");
  } finally {
    _clearWindow();
  }
});


test("saveTweaks: no throw when localStorage is undefined", () => {
  _clearWindow();
  // Window object missing entirely — jsdom-free test env. Must NOT
  // throw — the caller's onChange handler shouldn't blow up because
  // the operator is on a privacy-mode browser.
  saveTweaks({ edgeStyle: "ortho" });
  // loadTweaks should also be safe.
  const t = loadTweaks();
  assert.deepEqual(t, TWEAK_DEFAULTS,
    "loadTweaks with no window → defaults");
});


test("loadTweaks + saveTweaks: partial save merges with defaults on load", () => {
  _mockLocalStorage();
  try {
    // The panel's onChange callback always passes the full merged
    // tweaks dict; but a future migration / external mutation might
    // write only a subset. loadTweaks() must still return a full
    // settings dict with defaults filling in any missing key.
    saveTweaks({ showLegend: false });
    const loaded = loadTweaks();
    assert.equal(loaded.showLegend, false,
      "saved field is preserved");
    // Every default key is present in the loaded dict.
    for (const key of Object.keys(TWEAK_DEFAULTS)) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(loaded, key),
        `loaded dict has default key '${key}'`,
      );
    }
    // The other defaults are unchanged.
    assert.equal(loaded.edgeStyle, TWEAK_DEFAULTS.edgeStyle);
    assert.equal(loaded.density, TWEAK_DEFAULTS.density);
    assert.equal(loaded.background, TWEAK_DEFAULTS.background);
  } finally {
    _clearWindow();
  }
});


test("saveTweaks: setItem throwing (quota) does not propagate", () => {
  // Simulates the browser hitting localStorage quota during setItem —
  // the helper must swallow the throw so the caller's UI doesn't break
  // mid-interaction.
  globalThis.window = {
    localStorage: {
      getItem() { return null; },
      setItem() { throw new Error("QuotaExceededError"); },
    },
  };
  try {
    // Must not throw.
    saveTweaks({ edgeStyle: "straight" });
    // And loadTweaks falls back cleanly — nothing was written.
    const t = loadTweaks();
    assert.deepEqual(t, TWEAK_DEFAULTS);
  } finally {
    _clearWindow();
  }
});


test("loadTweaks: storage key is the documented 'mlss.topology.tweaks'", () => {
  // Lock the key down — changing it without a migration would orphan
  // every operator's saved tweaks. The store module exposes
  // TWEAKS_STORAGE_KEY for exactly this assertion.
  assert.equal(TWEAKS_STORAGE_KEY, "mlss.topology.tweaks",
    "storage key matches the documented value");
});
