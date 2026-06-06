/**
 * localStorage persistence helper for the Display options panel
 * (Task G, renamed from "Tweaks" in Task H).
 *
 * The panel itself stays pure
 * (`tweaks-panel.mjs::renderDisplayOptionsPanel`) and fires
 * `onChange(key, value, allTweaks)` on every control interaction. The
 * page boot wraps that callback with `saveTweaks(all)` so the
 * operator's last choices survive a reload — `loadTweaks()` runs once
 * at cold-start to retrieve them.
 *
 * Defensive defaults: localStorage can be undefined (jsdom test env),
 * the stored JSON can be corrupt, the setItem call can throw on quota.
 * Each path degrades to the TWEAK_DEFAULTS rather than crashing the
 * page — losing one operator's stored choices is preferable to never
 * loading the topology page at all.
 *
 * Storage shape:
 *
 *   key:   "mlss.topology.tweaks"
 *   value: JSON.stringify({...TWEAK_DEFAULTS, ...overrides})
 *
 * Stored values are deep-merged with TWEAK_DEFAULTS on load so a new
 * setting added to the defaults dict in a later release is filled in
 * with its default for any operator whose last save predated it. The
 * storage key + export names KEEP the "tweaks" word for back-compat —
 * Task H only renamed the user-facing label, not the persistence shape.
 */

import { TWEAK_DEFAULTS } from "./components/tweaks-panel.mjs";

const STORAGE_KEY = "mlss.topology.tweaks";


/**
 * Read the locally-stored tweaks, merged with TWEAK_DEFAULTS so any
 * new key added in a later release falls back to its default. Returns
 * a fresh defaults object on:
 *
 *   - no `window.localStorage` (jsdom default)
 *   - no value under STORAGE_KEY
 *   - corrupt JSON
 *   - getItem throwing (browser privacy mode, quota errors, etc.)
 *
 * @returns {object} merged tweaks object — safe to spread into state.
 */
export function loadTweaks() {
  try {
    const ls = typeof window !== "undefined" ? window.localStorage : null;
    if (!ls || typeof ls.getItem !== "function") {
      return { ...TWEAK_DEFAULTS };
    }
    const raw = ls.getItem(STORAGE_KEY);
    if (!raw) return { ...TWEAK_DEFAULTS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { ...TWEAK_DEFAULTS };
    return { ...TWEAK_DEFAULTS, ...parsed };
  } catch (_exc) {
    return { ...TWEAK_DEFAULTS };
  }
}


/**
 * Write the tweaks object to localStorage. Silent on failure (no
 * window, no setItem, quota throw, JSON.stringify throw on a cyclic
 * input) — the next page load will rehydrate from whatever was last
 * saved successfully, which is still better than crashing the panel.
 *
 * @param {object} tweaks  Settings to persist.
 */
export function saveTweaks(tweaks) {
  try {
    const ls = typeof window !== "undefined" ? window.localStorage : null;
    if (!ls || typeof ls.setItem !== "function") return;
    ls.setItem(STORAGE_KEY, JSON.stringify(tweaks));
  } catch (_exc) {
    // ignore — see file header for the failure-mode rationale.
  }
}


/**
 * Exposed for tests + the rare admin-flow path that wants the canonical
 * storage key without re-deriving it.
 */
export const TWEAKS_STORAGE_KEY = STORAGE_KEY;
