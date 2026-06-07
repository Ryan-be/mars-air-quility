"""Periodic loop driving every enabled auto-mode smart plug.

Mirrors the daemon-thread pattern used by
:mod:`mlss_monitor.notifications.dispatcher` and the backup workers:
``start_evaluator()`` spawns a named daemon thread that calls
:func:`evaluate_once` every :data:`EVAL_INTERVAL_S` seconds, swallowing
all exceptions so a single bad row never kills the loop.

Decision flow per tick (see plan §3.4):

1. Walk ``smart_plugs`` via :func:`mlss_monitor.effectors.store.list_smart_plugs`.
2. Skip disabled rows (``is_enabled = 0``).
3. Skip rows the operator has put under manual control (``auto_mode = 0``).
4. Resolve the live plug handle via :func:`runtime.get_handle`; skip if
   absent (e.g. plug not on the LAN at boot, or freshly disabled mid-tick).
5. Resolve the per-type controller via
   :func:`mlss_monitor.effectors.registry.controller_for`; skip unknown.
6. Fetch the relevant reading (hub: latest hot_tier snapshot row;
   grow: latest ``grow_telemetry`` row for the bound unit).
7. Ask the controller :meth:`should_be_on(reading, rules)`.
8. If the desired state matches ``current_state`` already, skip — this
   is the cheap idempotence guard that keeps us from re-publishing
   SSE events every tick.
9. Otherwise dispatch ``handle.switch(want_on)`` through
   ``state.thread_loop`` (the shared async loop the legacy fan code
   already uses), persist the new ``current_state`` via
   :func:`store.update_last_state`, and publish
   ``effector_state_changed`` on the event bus.

The evaluator replaces the inline ``if settings['enabled'] and
fan_mode == 'auto':`` block that used to live in :func:`app.log_data`;
the legacy ``POST /api/effector`` shim's call into
:func:`api_effectors_v2.apply_state` now flips ``auto_mode = 0`` so
the evaluator backs off the row entirely until the operator returns
to ``"auto"``.
"""
from __future__ import annotations

import asyncio
import logging
import sqlite3
import threading
import time

from database.init_db import DB_FILE
from mlss_monitor import state
from mlss_monitor.effectors import runtime, store
from mlss_monitor.effectors.registry import controller_for

log = logging.getLogger(__name__)

# Tick rate. 10s matches the existing LOG_INTERVAL default and is fast
# enough to react to a step-change reading inside one normal log cycle
# without flogging the SQLite reader.
EVAL_INTERVAL_S = 10


def _read_for_plug(plug: dict) -> dict | None:
    """Return the latest reading dict for *plug*, or ``None`` if unavailable.

    * Hub-scope plugs read the last entry from
      :meth:`mlss_monitor.hot_tier.HotTier.snapshot` (the in-memory ring
      buffer the sensor loop populates every second).
    * Grow-scope plugs read the latest ``grow_telemetry`` row for the
      bound ``grow_unit_id`` — one short-lived SQLite connection per
      call, 5s timeout to match the rest of the hub-room writers.

    The return is ALWAYS a plain dict so the per-type controllers can
    use ``reading.get("temperature")`` uniformly — ``hot_tier.snapshot()``
    returns ``NormalisedReading`` dataclass instances which don't have
    a ``.get()``, so we coerce via :func:`dataclasses.asdict` here.
    Without this coercion every fan-family ``evaluate()`` raised
    ``AttributeError`` and the side-panel "Why?" never populated.
    """
    if plug["scope"] == "hub":
        hot = state.hot_tier
        if hot is None:
            return None
        snap = hot.snapshot()
        if not snap:
            return None
        last = snap[-1]
        if isinstance(last, dict):
            return last
        # NormalisedReading dataclass → dict so reading.get(...) works.
        try:
            import dataclasses
            if dataclasses.is_dataclass(last):
                return dataclasses.asdict(last)
        except Exception:  # pylint: disable=broad-except
            pass
        # Last-resort coercion via __dict__ for any other shape.
        return getattr(last, "__dict__", None) or {}

    # grow_unit-scope: pull the freshest telemetry row for the unit.
    conn = sqlite3.connect(DB_FILE, timeout=5)
    conn.row_factory = sqlite3.Row
    try:
        row = conn.execute(
            "SELECT * FROM grow_telemetry WHERE unit_id = ? "
            "ORDER BY timestamp_utc DESC LIMIT 1",
            (plug["grow_unit_id"],),
        ).fetchone()
    finally:
        conn.close()
    return dict(row) if row else None


def evaluate_once() -> None:
    """One full pass over every smart_plug row. Idempotent + safe to
    call from a test (no side effects beyond DB writes + SSE publish).

    For every enabled auto-mode row the controller's full
    :meth:`EffectorController.evaluate` is called (not just
    ``should_be_on``) so the per-rule reasoning dict can be persisted
    via :func:`store.update_last_evaluation`. The side-panel "Why?"
    surface reads that blob on every render — operators expect to see
    the *latest* reasoning every tick, not only on state flips.
    """
    for plug in store.list_smart_plugs():
        try:
            _evaluate_one(plug)
        except Exception as exc:  # pylint: disable=broad-except
            # One bad row must NOT swallow the whole tick — the side-panel
            # "Why?" surface depends on every other plug getting a fresh
            # update_last_evaluation() call before _loop() sleeps again.
            log.error("evaluator: plug %s evaluation aborted: %s",
                      plug.get("id"), exc)


def _evaluate_one(plug: dict) -> None:
    """Decision + persistence for one plug. Extracted so the outer
    iteration can isolate exceptions (each tick must persist evaluations
    for every plug it can, even if one mid-list plug raises)."""
    if not plug["is_enabled"] or not plug["auto_mode"]:
        return
    # Resolve via the runtime registry so live add/remove/refresh take
    # effect on the next tick — reading state.smart_plugs[id] directly
    # would miss any mutation since startup (the dict is still mirrored
    # for legacy readers but the registry is the source of truth).
    handle = runtime.get_handle(plug["id"])
    if handle is None:
        log.debug(
            "evaluator: plug %s has no runtime handle (disabled or "
            "deleted), skipping", plug["id"],
        )
        return
    ctrl_cls = controller_for(plug["effector_type"])
    if ctrl_cls is None:
        return
    reading = _read_for_plug(plug)
    if reading is None:
        return

    evaluation = ctrl_cls().evaluate(reading, plug["rules"] or {})
    # Persist the reasoning on every pass — even when the decision
    # hasn't changed — so the side panel always shows the latest
    # rule-by-rule explanation.
    store.update_last_evaluation(plug["id"], evaluation)

    desired = evaluation["decision"]
    if plug["current_state"] == desired:
        return
    loop = getattr(state, "thread_loop", None)
    if loop is None:
        # The shared async loop hasn't been initialised yet (e.g.
        # tests that imported the evaluator before app.py wired
        # state.thread_loop) — skip rather than blow up.
        return
    try:
        future = asyncio.run_coroutine_threadsafe(
            handle.switch(desired == "on"), loop,
        )
        future.result(timeout=5)
    except Exception as exc:  # pylint: disable=broad-except
        log.error("evaluator: switch failed for plug %s: %s",
                  plug["id"], exc)
        return
    store.update_last_state(plug["id"], desired)
    bus = getattr(state, "event_bus", None)
    if bus is not None:
        bus.publish("effector_state_changed", {
            "id":    plug["id"],
            "state": desired,
            "auto":  True,
        })


def _loop() -> None:
    """Infinite evaluator loop. Swallows ALL exceptions so a single
    bad row never kills the daemon. Catches at the outermost level
    because :func:`evaluate_once` already swallows per-plug errors;
    the catch here is belt-and-braces for an unexpected store-layer
    failure that escapes that inner net.
    """
    while True:
        try:
            evaluate_once()
        except Exception as exc:  # pylint: disable=broad-except
            log.error("evaluator loop error: %s", exc)
        time.sleep(EVAL_INTERVAL_S)


def start_evaluator() -> threading.Thread:
    """Spawn the evaluator daemon thread and return its handle.

    Named ``effector-evaluator`` so ``ps`` / journalctl / Python's
    introspection (``threading.enumerate()``) all show what it is.
    Daemon-flag so the thread dies with the process; no graceful
    shutdown hook is needed because the loop only ever sleeps.
    """
    thread = threading.Thread(
        target=_loop, daemon=True, name="effector-evaluator",
    )
    thread.start()
    return thread
