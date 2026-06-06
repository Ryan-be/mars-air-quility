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
