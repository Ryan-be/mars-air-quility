"""Verify state.fan_smart_plug is recomputed (lowest-id enabled hub
fan, or None) after every runtime mutation. The legacy /api/fan/*
routes depend on this alias."""
import pytest
from unittest.mock import patch
from database.init_db import create_db
from mlss_monitor.effectors import runtime
from mlss_monitor.effectors.store import create_smart_plug
from mlss_monitor import state as app_state


@pytest.fixture
def fresh(monkeypatch, tmp_path):
    db = str(tmp_path / "t.db")
    import database.init_db as dbi
    monkeypatch.setattr(dbi, "DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.effectors.store.DB_FILE", db)
    create_db()
    runtime._reset_for_test()
    app_state.fan_smart_plug = None
    yield db
    runtime._reset_for_test()
    app_state.fan_smart_plug = None


def test_alias_picks_lowest_id_enabled_hub_fan(fresh):
    a = create_smart_plug(label="A", effector_type="fan", scope="hub",
                          kasa_host="192.0.2.1", is_enabled=1)
    b = create_smart_plug(label="B", effector_type="fan", scope="hub",
                          kasa_host="192.0.2.2", is_enabled=1)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        runtime.load_all_from_db()
    assert app_state.fan_smart_plug is runtime.get_handle(a), \
        "alias must point at the lowest-id enabled hub fan"


def test_alias_becomes_none_when_only_fan_is_deleted(fresh):
    a = create_smart_plug(label="A", effector_type="fan", scope="hub",
                          kasa_host="192.0.2.1", is_enabled=1)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        runtime.load_all_from_db()
    assert app_state.fan_smart_plug is not None
    runtime.remove(a)
    assert app_state.fan_smart_plug is None, \
        "deleting the last enabled hub fan must null the alias"


def test_alias_falls_back_to_next_lowest_when_first_is_disabled(fresh):
    a = create_smart_plug(label="A", effector_type="fan", scope="hub",
                          kasa_host="192.0.2.1", is_enabled=1)
    b = create_smart_plug(label="B", effector_type="fan", scope="hub",
                          kasa_host="192.0.2.2", is_enabled=1)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        runtime.load_all_from_db()
    assert app_state.fan_smart_plug is runtime.get_handle(a)
    # Simulate "row A disabled" by removing its handle.
    runtime.remove(a)
    assert app_state.fan_smart_plug is runtime.get_handle(b)


def test_grow_unit_fan_does_NOT_become_alias(fresh):
    """Only hub-scoped fans count for the legacy alias."""
    a = create_smart_plug(label="GrowFan", effector_type="fan", scope="grow_unit",
                          kasa_host="192.0.2.10", is_enabled=1, grow_unit_id=1)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        runtime.load_all_from_db()
    assert app_state.fan_smart_plug is None, \
        "grow-unit-scoped fans must not back the legacy hub alias"
