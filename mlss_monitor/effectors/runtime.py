"""Runtime registry of live KasaSmartPlug handles, keyed by smart_plugs.id.

Owns the in-memory dict that the evaluator + state-toggle routes read
to get a working hardware handle for a given DB row. Replaces the loose
``state.smart_plugs`` dict that was assigned wholesale at startup and
never updated when DB rows changed — making operator-driven CRUD
require a service restart.

Thread-safety: every mutation grabs a module-level RLock. Reads are
lock-free because ``dict.get`` is atomic in CPython and we publish a
fresh dict reference on every full reload (``load_all_from_db``) rather
than partial-mutating the live one. Mutating helpers
(``add_or_replace`` / ``remove`` / ``disable``) write into the existing
dict under the lock — single-key writes are also atomic under the GIL,
so concurrent ``get_handle`` callers never observe a torn entry.
``get_active_hub_fan_handle`` is also lock-free — it reads the cached
``state.fan_smart_plug`` alias (kept current by
``_recompute_legacy_fan_alias``) rather than querying the DB.

The legacy alias ``state.fan_smart_plug`` is recomputed by
``_recompute_legacy_fan_alias`` after every mutation so legacy callers
(``/api/fan/*``, ``/api/effector`` shim) keep working.
"""
from __future__ import annotations

import logging
import threading
from typing import Optional

from external_api_interfaces.kasa_smart_plug import KasaSmartPlug
from mlss_monitor.effectors import store

log = logging.getLogger(__name__)

_lock = threading.RLock()
_handles: dict[int, KasaSmartPlug] = {}


def _reset_for_test() -> None:
    """Test-only — wipe registry between tests."""
    global _handles
    with _lock:
        _handles = {}


def load_all_from_db() -> int:
    """Build handles for every enabled smart_plugs row. Returns count."""
    with _lock:
        new: dict[int, KasaSmartPlug] = {}
        for row in store.list_smart_plugs():
            if not row.get("is_enabled"):
                continue
            try:
                new[row["id"]] = KasaSmartPlug(row["kasa_host"])
            except Exception as exc:  # pragma: no cover - constructor is sync, doesn't I/O
                log.warning(
                    "Failed to build handle for plug %s: %s", row["id"], exc,
                )
        global _handles
        _handles = new
        _recompute_legacy_fan_alias()
        return len(new)


def add_or_replace(plug_id: int) -> Optional[KasaSmartPlug]:
    """Read the row, build a fresh handle, replace any existing one.

    Returns the new handle, or ``None`` if the row no longer exists or
    is disabled (in which case the call behaves like :func:`remove`).
    """
    with _lock:
        row = store.get_smart_plug(plug_id)
        if row is None or not row.get("is_enabled"):
            _handles.pop(plug_id, None)
            _recompute_legacy_fan_alias()
            return None
        handle = KasaSmartPlug(row["kasa_host"])
        _handles[plug_id] = handle
        _recompute_legacy_fan_alias()
        return handle


def remove(plug_id: int) -> None:
    """Drop the handle for the given id. No-op if absent."""
    with _lock:
        _handles.pop(plug_id, None)
        _recompute_legacy_fan_alias()


def disable(plug_id: int) -> None:
    """Currently identical to :func:`remove` — disabled rows have no live handle.

    Separate name because the public API draws a semantic distinction
    (the row stays in the DB, only the runtime handle is freed).
    """
    remove(plug_id)


def refresh(plug_id: int) -> Optional[KasaSmartPlug]:
    """Rebuild the handle for an existing row without changing DB config.

    Useful when the operator clicks the side-panel ``Reconnect`` button —
    the row is unchanged but we re-establish the network connection.
    """
    return add_or_replace(plug_id)


def get_handle(plug_id: int) -> Optional[KasaSmartPlug]:
    """Return the live handle, or ``None`` if no handle exists.

    Lock-free read — see module docstring.
    """
    return _handles.get(plug_id)


def list_handles() -> dict[int, KasaSmartPlug]:
    """Return a snapshot copy of the current id→handle map."""
    with _lock:
        return dict(_handles)


def get_active_hub_fan_handle() -> Optional[KasaSmartPlug]:
    """Return the live handle for the lowest-id enabled hub fan, or None.

    Delegates to the ``state.fan_smart_plug`` alias which is kept
    current by :func:`_recompute_legacy_fan_alias` after every registry
    mutation.  This is a lock-free attribute read — no DB round-trip,
    no lock acquisition.

    Note: callers that need the canonical "room fan" should prefer this
    function over reading ``state.fan_smart_plug`` directly so that the
    resolution strategy (lowest-id, hub scope, fan type) stays in one
    place and any future change (e.g. multi-hub routing) only needs a
    single edit here.
    """
    from mlss_monitor import state as app_state  # local — avoid circular import
    return app_state.fan_smart_plug  # type: ignore[return-value]


def _recompute_legacy_fan_alias() -> None:
    """Reassign ``state.fan_smart_plug`` to the lowest-id enabled hub fan,
    or ``None`` if no such row exists. Must be called inside ``_lock``.

    Imported lazily to avoid circular import (``state`` itself imports
    nothing here, but :mod:`mlss_monitor.app` may import ``runtime``
    during startup).
    """
    from mlss_monitor import state as app_state  # local import — circular
    candidates = []
    for row in store.list_smart_plugs():
        if (row.get("scope") == "hub"
                and row.get("effector_type") == "fan"
                and row.get("is_enabled")):
            candidates.append(row["id"])
    candidates.sort()
    # Walk in id order and pick the first one that has a live handle.
    # A row may be is_enabled=1 in the DB but have no runtime handle (e.g.
    # the handle was explicitly removed via runtime.remove() as part of a
    # disable flow that hasn't yet persisted back to the DB row — the DB
    # write and the handle drop are two separate steps for the caller).
    for cid in candidates:
        handle = _handles.get(cid)
        if handle is not None:
            app_state.fan_smart_plug = handle
            return
    app_state.fan_smart_plug = None
