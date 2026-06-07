"""Runtime registry — live KasaSmartPlug handles keyed by smart_plugs.id."""
import pytest
from unittest.mock import MagicMock, patch

from database.init_db import create_db
from mlss_monitor.effectors import runtime
from mlss_monitor.effectors.store import create_smart_plug


@pytest.fixture
def fresh_registry(monkeypatch, tmp_path):
    db = str(tmp_path / "test.db")
    import database.init_db as dbi
    monkeypatch.setattr(dbi, "DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.effectors.store.DB_FILE", db)
    create_db()
    runtime._reset_for_test()
    yield db
    runtime._reset_for_test()


def test_load_all_from_db_builds_one_handle_per_enabled_row(fresh_registry):
    create_smart_plug(label="A", effector_type="fan", scope="hub",
                     kasa_host="192.0.2.10", is_enabled=1)
    create_smart_plug(label="B", effector_type="fan", scope="hub",
                     kasa_host="192.0.2.11", is_enabled=0)  # disabled
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug") as Mock:
        runtime.load_all_from_db()
    handles = runtime.list_handles()
    assert len(handles) == 1, "disabled row must be skipped"


def test_add_or_replace_creates_handle_if_missing(fresh_registry):
    row_id = create_smart_plug(label="Fan", effector_type="fan", scope="hub",
                               kasa_host="192.0.2.10", is_enabled=1)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug") as Mock:
        runtime.add_or_replace(row_id)
    assert runtime.get_handle(row_id) is not None


def test_add_or_replace_rebuilds_handle_if_present(fresh_registry):
    row_id = create_smart_plug(label="Fan", effector_type="fan", scope="hub",
                               kasa_host="192.0.2.10", is_enabled=1)
    # side_effect makes each call return a fresh sentinel so we can prove the
    # second add_or_replace really did re-invoke the constructor (rather than
    # just returning the cached handle). Without side_effect, MagicMock's
    # return_value is shared across calls and the `is not` check would pass
    # trivially regardless of behaviour.
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug",
               side_effect=lambda *a, **kw: MagicMock()):
        runtime.add_or_replace(row_id)
        first = runtime.get_handle(row_id)
        runtime.add_or_replace(row_id)
        second = runtime.get_handle(row_id)
    assert first is not second, "second call must rebuild"


def test_remove_drops_handle(fresh_registry):
    row_id = create_smart_plug(label="X", effector_type="fan", scope="hub",
                               kasa_host="192.0.2.10", is_enabled=1)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        runtime.add_or_replace(row_id)
        assert runtime.get_handle(row_id) is not None
        runtime.remove(row_id)
        assert runtime.get_handle(row_id) is None


def test_get_handle_returns_none_for_unknown(fresh_registry):
    assert runtime.get_handle(9999) is None


def test_refresh_is_alias_for_add_or_replace(fresh_registry):
    row_id = create_smart_plug(label="X", effector_type="fan", scope="hub",
                               kasa_host="192.0.2.10", is_enabled=1)
    # See `test_add_or_replace_rebuilds_handle_if_present` for why
    # side_effect is needed — distinct sentinels per call.
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug",
               side_effect=lambda *a, **kw: MagicMock()):
        runtime.add_or_replace(row_id)
        first = runtime.get_handle(row_id)
        runtime.refresh(row_id)
        second = runtime.get_handle(row_id)
    assert first is not second


def test_evaluator_uses_runtime_get_handle(fresh_registry, monkeypatch):
    """The evaluator must call runtime.get_handle(plug_id) on each tick
    rather than reading state.smart_plugs[plug_id] directly — that way
    a runtime mutation (add/remove/refresh) takes effect on the next
    tick without restart."""
    from mlss_monitor import state as app_state
    from mlss_monitor.effectors import evaluator
    monkeypatch.setattr(
        "mlss_monitor.effectors.evaluator.DB_FILE",
        fresh_registry,
    )
    row_id = create_smart_plug(label="Fan", effector_type="fan", scope="hub",
                               kasa_host="192.0.2.10", is_enabled=1,
                               auto_mode=1, current_state="off",
                               rules={"temp_max": 20.0, "tvoc_max": 500,
                                      "humidity_max": 70.0, "pm25_max": 25.0,
                                      "temp_enabled": True, "tvoc_enabled": True,
                                      "humidity_enabled": False,
                                      "pm25_enabled": False})
    # Stand up a hot_tier snapshot that will provoke a state flip so the
    # evaluator actually resolves the live handle (idempotence skips
    # the resolve when current_state == desired).
    hot_tier = MagicMock()
    # temperature_c=25 > temp_max=20 ensures desired_state != current_state ("off"),
    # so the evaluator reaches runtime.get_handle rather than short-circuiting at
    # the idempotence guard (would skip resolve if current_state == desired).
    hot_tier.snapshot.return_value = [{
        "temperature_c": 25.0, "humidity_pct": 50.0,
        "eco2_ppm": 400, "tvoc_ppb": 100,
    }]
    monkeypatch.setattr(app_state, "hot_tier", hot_tier, raising=False)
    monkeypatch.setattr(app_state, "thread_loop", MagicMock(), raising=False)
    monkeypatch.setattr(app_state, "event_bus", None, raising=False)
    fake_future = MagicMock()
    fake_future.result.return_value = None
    monkeypatch.setattr(evaluator.asyncio, "run_coroutine_threadsafe",
                        lambda coro, loop: fake_future)

    fake_handle = MagicMock()
    with patch.object(runtime, "get_handle", return_value=fake_handle) as mock_get:
        evaluator.evaluate_once()
    mock_get.assert_called_with(row_id)
