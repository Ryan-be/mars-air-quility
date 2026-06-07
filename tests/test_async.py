"""
Tests for async fan control behaviour.

The app runs a single long-lived asyncio event loop inside a daemon thread
(thread_loop).  All smart-plug I/O must be dispatched through that loop via
asyncio.run_coroutine_threadsafe().  These tests verify:

  1. thread_loop is actually running and accepts real coroutines
  2. log_data() dispatches to thread_loop and never calls asyncio.run()
  3. log_data() is fire-and-forget (does NOT block on .result())
  4. control_fan() DOES block on .result() so the HTTP response is accurate
  5. get_fan_state() calls plug.update() first, then get_state()
  6. All three paths handle smart-plug exceptions without crashing the app
"""
import asyncio
import threading
from unittest.mock import MagicMock

import pytest

import mlss_monitor.state as app_state
from conftest import fake_sensors


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _make_future(return_value=None, raise_exc=None):
    """Return a mock concurrent.futures.Future."""
    f = MagicMock()
    if raise_exc:
        f.result.side_effect = raise_exc
    else:
        f.result.return_value = return_value
    return f


# ---------------------------------------------------------------------------
# 1. thread_loop integration
# ---------------------------------------------------------------------------

class TestThreadLoop:
    """The background event loop must be live and running in its own thread."""

    def test_loop_is_running(self):
        import mlss_monitor.app as app_module
        assert app_module.thread_loop.is_running()

    def test_loop_runs_in_different_thread(self):
        import mlss_monitor.app as app_module

        loop_thread_id = []

        async def capture():
            loop_thread_id.append(threading.current_thread().ident)

        future = asyncio.run_coroutine_threadsafe(capture(), app_module.thread_loop)
        future.result(timeout=2)

        assert loop_thread_id[0] != threading.current_thread().ident

    def test_loop_executes_coroutine_and_returns_value(self):
        import mlss_monitor.app as app_module

        async def add(a, b):
            return a + b

        future = asyncio.run_coroutine_threadsafe(add(2, 3), app_module.thread_loop)
        assert future.result(timeout=2) == 5

    def test_loop_handles_coroutine_exception(self):
        import mlss_monitor.app as app_module

        async def boom():
            raise ValueError("intentional")

        future = asyncio.run_coroutine_threadsafe(boom(), app_module.thread_loop)
        with pytest.raises(ValueError, match="intentional"):
            future.result(timeout=2)


# ---------------------------------------------------------------------------
# 2 & 3. log_data() dispatch behaviour
# ---------------------------------------------------------------------------

# inline fan loop removed; covered by evaluator tests now
@pytest.mark.skip(
    reason="inline fan loop removed in Phase 3 of the MLSS topology "
           "feature; switch dispatch covered by "
           "tests/test_effector_evaluator.py::TestEvaluateOnceHubFan",
)
class TestLogDataAsyncDispatch:
    """log_data() must use run_coroutine_threadsafe, target thread_loop,
    and must NOT block the logging thread by calling .result()."""

    def _run(self, monkeypatch, db, temp=25.0, tvoc=600, enabled=True):
        import mlss_monitor.app as app_module
        from database.db_logger import update_fan_settings

        update_fan_settings(0, 500, 0.0, 20.0, enabled)
        monkeypatch.setattr(app_module, "read_sensors", lambda: fake_sensors(temp, 50, 300, tvoc))
        monkeypatch.setattr(app_module, "log_sensor_data", lambda *a, **kw: None)
        monkeypatch.setattr(app_module, "_collect_health", lambda: {})

        mock_future = MagicMock()
        threadsafe_calls = []

        def fake_threadsafe(coro, loop):
            threadsafe_calls.append({"coro": coro, "loop": loop})
            return mock_future

        monkeypatch.setattr(app_module.asyncio, "run_coroutine_threadsafe", fake_threadsafe)

        # asyncio.run() must never be touched — make it blow up if called
        monkeypatch.setattr(
            app_module.asyncio, "run",
            MagicMock(side_effect=AssertionError("log_data must not call asyncio.run()"))
        )

        app_module.log_data()
        return threadsafe_calls, mock_future

    def test_run_coroutine_threadsafe_is_called(self, db, monkeypatch):
        # get_power() + switch() = 2 calls when auto is enabled
        calls, _ = self._run(monkeypatch, db)
        assert len(calls) == 2

    def test_dispatches_to_thread_loop(self, db, monkeypatch):
        import mlss_monitor.app as app_module
        calls, _ = self._run(monkeypatch, db)
        assert all(c["loop"] is app_module.thread_loop for c in calls)

    def test_asyncio_run_is_never_called(self, db, monkeypatch):
        # Would raise AssertionError if asyncio.run() is invoked — test passes if silent
        self._run(monkeypatch, db)

    def test_get_power_result_is_awaited(self, db, monkeypatch):
        """get_power() blocks (with timeout) so watts can be stored; switch() is fire-and-forget."""
        _, mock_future = self._run(monkeypatch, db)
        # .result() is called at least once (for get_power)
        mock_future.result.assert_called()

    def test_no_switch_dispatch_when_auto_disabled(self, db, monkeypatch):
        # get_power() is always dispatched; switch() is NOT when auto is disabled
        calls, _ = self._run(monkeypatch, db, enabled=False)
        assert len(calls) == 1  # only get_power

    def test_switch_true_when_temp_over_max(self, db, monkeypatch):
        import mlss_monitor.app as app_module
        from database.db_logger import update_fan_settings
        update_fan_settings(0, 500, 0.0, 20.0, True)

        captured_coro_args = []
        mock_future = MagicMock()

        original_switch = app_state.fan_smart_plug.switch

        def spy_switch(state):
            captured_coro_args.append(state)
            return original_switch(state)

        monkeypatch.setattr(app_state.fan_smart_plug, "switch", spy_switch)
        monkeypatch.setattr(app_module, "read_sensors", lambda: fake_sensors(25.0, 50, 300, 100))
        monkeypatch.setattr(app_module, "log_sensor_data", lambda *a, **kw: None)
        monkeypatch.setattr(app_module.asyncio, "run_coroutine_threadsafe", lambda coro, loop: mock_future)

        app_module.log_data()
        assert captured_coro_args == [True]

    def test_switch_false_when_below_thresholds(self, db, monkeypatch):
        import mlss_monitor.app as app_module
        from database.db_logger import update_fan_settings
        update_fan_settings(0, 500, 0.0, 20.0, True)

        captured_coro_args = []
        mock_future = MagicMock()
        original_switch = app_state.fan_smart_plug.switch

        def spy_switch(state):
            captured_coro_args.append(state)
            return original_switch(state)

        monkeypatch.setattr(app_state.fan_smart_plug, "switch", spy_switch)
        monkeypatch.setattr(app_module, "read_sensors", lambda: fake_sensors(15.0, 50, 300, 100))
        monkeypatch.setattr(app_module, "log_sensor_data", lambda *a, **kw: None)
        monkeypatch.setattr(app_module.asyncio, "run_coroutine_threadsafe", lambda coro, loop: mock_future)

        app_module.log_data()
        assert captured_coro_args == [False]

    def test_plug_exception_does_not_crash_log_loop(self, db, monkeypatch):
        import mlss_monitor.app as app_module
        from database.db_logger import update_fan_settings
        update_fan_settings(0, 500, 0.0, 20.0, True)

        monkeypatch.setattr(app_module, "read_sensors", lambda: fake_sensors(25.0, 50, 300, 100))
        monkeypatch.setattr(app_module, "log_sensor_data", lambda *a, **kw: None)
        monkeypatch.setattr(
            app_module.asyncio, "run_coroutine_threadsafe",
            MagicMock(side_effect=Exception("plug unreachable"))
        )

        # Must not raise — exceptions are caught inside log_data
        app_module.log_data()


# ---------------------------------------------------------------------------
# 4. POST /api/effector — must block on .result() for the fan smart plug
# ---------------------------------------------------------------------------

class TestControlFanAsyncDispatch:
    """The POST /api/effector endpoint must wait for the plug before responding.

    Phase 2 of the MLSS topology migration routed the legacy POST shim
    through ``api_effectors_v2.apply_state`` rather than the legacy
    in-memory registry. The dispatch still happens via
    ``asyncio.run_coroutine_threadsafe`` against ``state.thread_loop``
    — these tests just patch the v2 module's asyncio instead of the
    legacy ``mlss_monitor.effectors.asyncio``.
    """

    def _seed_fan_row(self, db_path):
        """Insert the smart_plugs row the shim resolves ``fan1`` to.

        ``app_client`` doesn't run the production fan-seed migration
        because no ``MLSS_FAN_KASA_SMART_PLUG_IP`` is set in the test
        env. We seed the row here directly so the shim has something to
        look up.
        """
        import sqlite3
        from datetime import datetime
        now = datetime.utcnow().isoformat()
        conn = sqlite3.connect(db_path)
        try:
            # Idempotent: skip if a fan row already exists from another
            # test in the same module run.
            existing = conn.execute(
                "SELECT id FROM smart_plugs WHERE effector_type='fan' "
                "AND scope='hub'"
            ).fetchone()
            if existing:
                return
            conn.execute(
                "INSERT INTO smart_plugs "
                "(label, effector_type, scope, kasa_host, protocol, "
                " is_enabled, auto_mode, current_state, created_at) "
                "VALUES ('Room fan', 'fan', 'hub', '192.0.2.250', "
                "        'kasa', 1, 1, 'unknown', ?)",
                (now,),
            )
            conn.commit()
        finally:
            conn.close()

    def _mock_threadsafe(self, monkeypatch, return_value=None, raise_exc=None):
        import mlss_monitor.routes.api_effectors_v2 as v2_module
        import database.db_logger as dbl
        mock_future = _make_future(return_value=return_value, raise_exc=raise_exc)
        calls = []

        def fake(coro, loop):
            calls.append({"coro": coro, "loop": loop})
            return mock_future

        monkeypatch.setattr(
            v2_module.asyncio, "run_coroutine_threadsafe", fake,
        )
        # Redirect the module-level DB_FILE snapshots so the shim's
        # row lookup + store writes hit the test DB.
        monkeypatch.setattr(
            "mlss_monitor.routes.api_effectors.DB_FILE", dbl.DB_FILE,
        )
        monkeypatch.setattr(
            "mlss_monitor.routes.api_effectors_v2.DB_FILE", dbl.DB_FILE,
        )
        monkeypatch.setattr(
            "mlss_monitor.effectors.store.DB_FILE", dbl.DB_FILE,
        )
        # apply_state now resolves handles via runtime.get_handle rather
        # than the stale state.smart_plugs snapshot.
        import mlss_monitor.effectors.runtime as _eff_runtime
        monkeypatch.setattr(
            _eff_runtime, "get_handle",
            lambda plug_id: app_state.fan_smart_plug,
        )
        self._seed_fan_row(dbl.DB_FILE)
        return calls, mock_future

    def _post_fan(self, client, state):
        return client.post("/api/effector", json={"key": "fan1", "state": state})

    def test_result_called_for_manual_on(self, app_client, monkeypatch):
        client, _ = app_client
        _, mock_future = self._mock_threadsafe(monkeypatch)
        self._post_fan(client, "on")
        mock_future.result.assert_called_once()

    def test_result_called_for_manual_off(self, app_client, monkeypatch):
        client, _ = app_client
        _, mock_future = self._mock_threadsafe(monkeypatch)
        self._post_fan(client, "off")
        mock_future.result.assert_called_once()

    def test_auto_mode_never_calls_plug(self, app_client, monkeypatch):
        """Switching to auto mode via /api/fan/mode must not touch the plug."""
        client, _ = app_client
        calls, mock_future = self._mock_threadsafe(monkeypatch)
        client.post("/api/fan/mode", json={"mode": "auto"})
        assert len(calls) == 0
        mock_future.result.assert_not_called()

    def test_dispatches_to_thread_loop(self, app_client, monkeypatch):
        client, _ = app_client
        calls, _ = self._mock_threadsafe(monkeypatch)
        self._post_fan(client, "on")
        assert calls[0]["loop"] is app_state.thread_loop

    def test_plug_timeout_returns_500(self, app_client, monkeypatch):
        client, _ = app_client
        self._mock_threadsafe(monkeypatch, raise_exc=TimeoutError("plug timed out"))
        res = self._post_fan(client, "on")
        assert res.status_code == 500
        assert "error" in res.get_json()

    def test_plug_network_error_returns_500(self, app_client, monkeypatch):
        client, _ = app_client
        self._mock_threadsafe(monkeypatch, raise_exc=Exception("connection refused"))
        res = self._post_fan(client, "on")
        assert res.status_code == 500

    def test_invalid_state_returns_400(self, app_client):
        client, _ = app_client
        res = self._post_fan(client, "broken")
        assert res.status_code == 400

    def test_unknown_key_returns_404(self, app_client):
        client, _ = app_client
        res = client.post("/api/effector", json={"key": "mystery", "state": "on"})
        assert res.status_code == 404


# ---------------------------------------------------------------------------
# 5 & 6. get_fan_state() — correct sequence + error handling
# ---------------------------------------------------------------------------

class TestGetFanStateAsync:
    """GET /api/fan/status must call update() first, then get_state(),
    and handle errors from either call gracefully."""

    def _setup_status_mocks(self, monkeypatch, update_exc=None, state_exc=None,
                            state_value=None):
        import mlss_monitor.routes.api_fan as fan_module

        update_future = _make_future(raise_exc=update_exc)
        state_future = _make_future(
            return_value=state_value or {"ip_address": "192.0.2.63", "state": True},
            raise_exc=state_exc,
        )

        futures = iter([update_future, state_future])
        call_order = []

        def fake_threadsafe(_coro, _loop):
            f = next(futures)
            if f is update_future:
                call_order.append("update")
            else:
                call_order.append("get_state")
            return f

        monkeypatch.setattr(fan_module.asyncio, "run_coroutine_threadsafe", fake_threadsafe)
        return update_future, state_future, call_order

    def test_update_called_before_get_state(self, app_client, monkeypatch):
        client, _ = app_client
        _, _, order = self._setup_status_mocks(monkeypatch)
        client.get("/api/fan/status")
        assert order == ["update", "get_state"]

    def test_update_result_awaited(self, app_client, monkeypatch):
        """update() result must be awaited so state is fresh before reading."""
        client, _ = app_client
        update_fut, _, _ = self._setup_status_mocks(monkeypatch)
        client.get("/api/fan/status")
        update_fut.result.assert_called_once()

    def test_state_result_awaited(self, app_client, monkeypatch):
        client, _ = app_client
        _, state_fut, _ = self._setup_status_mocks(monkeypatch)
        client.get("/api/fan/status")
        state_fut.result.assert_called_once()

    def test_returns_plug_state(self, app_client, monkeypatch):
        client, _ = app_client
        self._setup_status_mocks(monkeypatch, state_value={"ip_address": "192.0.2.63", "state": True})
        res = client.get("/api/fan/status")
        assert res.status_code == 200
        assert res.get_json()["state"] is True

    def test_update_failure_returns_503(self, app_client, monkeypatch):
        client, _ = app_client
        import mlss_monitor.routes.api_fan as fan_module

        mock_future = _make_future(raise_exc=Exception("update failed"))
        monkeypatch.setattr(fan_module.asyncio, "run_coroutine_threadsafe",
                            lambda coro, loop: mock_future)

        res = client.get("/api/fan/status")
        # 503: smart plug read failed (plug.update() raised)
        assert res.status_code == 503
        assert "error" in res.get_json()

    def test_get_state_failure_returns_503(self, app_client, monkeypatch):
        client, _ = app_client
        update_fut = _make_future()
        state_fut = _make_future(raise_exc=Exception("state read failed"))
        futures = iter([update_fut, state_fut])

        import mlss_monitor.routes.api_fan as fan_module
        monkeypatch.setattr(fan_module.asyncio, "run_coroutine_threadsafe",
                            lambda coro, loop: next(futures))

        res = client.get("/api/fan/status")
        # 503: smart plug read failed (get_state() raised)
        assert res.status_code == 503
        assert "error" in res.get_json()
