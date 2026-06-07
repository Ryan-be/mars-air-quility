"""Confirm POST/PATCH/DELETE/reconnect on /api/effectors mutate both
DB and runtime registry and publish the right SSE event."""
import pytest
from unittest.mock import patch

from database.init_db import create_db
from mlss_monitor.effectors import runtime


def _login(client, role: str = "admin"):
    """Stamp a logged-in session on the test client."""
    with client.session_transaction() as sess:
        sess["logged_in"] = True
        sess["user"] = f"test-{role}"
        sess["user_role"] = role
        sess["user_id"] = None


@pytest.fixture
def client(monkeypatch, tmp_path):
    db = str(tmp_path / "test.db")
    import database.init_db as dbi
    monkeypatch.setattr(dbi, "DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.effectors.store.DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.routes.api_effectors_v2.DB_FILE", db)
    create_db()
    runtime._reset_for_test()

    # Build a minimal Flask app that has the blueprint + a real EventBus so
    # SSE assertions work, without booting the full mlss_monitor.app server.
    from flask import Flask
    from mlss_monitor.routes.api_effectors_v2 import api_effectors_v2_bp
    from mlss_monitor import state as app_state
    from mlss_monitor.event_bus import EventBus

    app = Flask(__name__)
    app.config["SECRET_KEY"] = "test"
    app.config["TESTING"] = True
    app.register_blueprint(api_effectors_v2_bp)

    # Install a fresh EventBus on state so handlers can publish events.
    bus = EventBus(max_history=50)
    monkeypatch.setattr(app_state, "event_bus", bus, raising=False)

    with app.test_client() as flask_client:
        _login(flask_client)
        yield flask_client

    runtime._reset_for_test()


def _post(client, url, json_body):
    return client.post(url, json=json_body)


def _patch(client, url, json_body):
    return client.patch(url, json=json_body)


def _delete(client, url):
    return client.delete(url)


# ── Task 5: POST /api/effectors ──────────────────────────────────────────────

def test_post_creates_db_row_runtime_handle_and_publishes_device_created(
        client, monkeypatch):
    from mlss_monitor import state as app_state
    sub = app_state.event_bus.subscribe(replay=False)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        res = _post(client, "/api/effectors", {
            "label": "New fan",
            "effector_type": "fan",
            "scope": "hub",
            "kasa_host": "192.0.2.20",
        })
    assert res.status_code in (200, 201), res.get_data(as_text=True)
    body = res.get_json()
    plug_id = body["id"]
    # 1. DB row created
    from mlss_monitor.effectors.store import get_smart_plug
    assert get_smart_plug(plug_id) is not None
    # 2. Runtime registry got the handle
    assert runtime.get_handle(plug_id) is not None
    # 3. device_created event published — drain the subscription queue
    seen = []
    while True:
        try:
            seen.append(sub.get_nowait())
        except Exception:
            break
    types = [e.get("event") for e in seen]
    assert "device_created" in types, f"expected device_created, got {types}"


# ── Task 6: PATCH /api/effectors/<id> ───────────────────────────────────────

def test_patch_changing_kasa_host_replaces_runtime_handle(client):
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug",
               side_effect=lambda *a, **kw: __import__("unittest.mock", fromlist=["MagicMock"]).MagicMock()):
        res = _post(client, "/api/effectors", {
            "label": "Old fan", "effector_type": "fan", "scope": "hub",
            "kasa_host": "192.0.2.10",
        })
    plug_id = res.get_json()["id"]
    original_handle = runtime.get_handle(plug_id)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug",
               side_effect=lambda *a, **kw: __import__("unittest.mock", fromlist=["MagicMock"]).MagicMock()):
        res = _patch(client, f"/api/effectors/{plug_id}",
                     {"kasa_host": "192.0.2.99"})
    assert res.status_code == 200
    new_handle = runtime.get_handle(plug_id)
    assert new_handle is not original_handle, "PATCHing host must rebuild handle"


def test_patch_disabling_drops_runtime_handle_and_publishes_status_changed(
        client, monkeypatch):
    from mlss_monitor import state as app_state
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        res = _post(client, "/api/effectors", {
            "label": "X", "effector_type": "fan", "scope": "hub",
            "kasa_host": "192.0.2.30",
        })
    plug_id = res.get_json()["id"]
    # Subscribe after the create event so we get a fresh queue.
    sub = app_state.event_bus.subscribe(replay=False)
    # PATCH disabled=True
    res = _patch(client, f"/api/effectors/{plug_id}", {"is_enabled": False})
    assert res.status_code == 200
    assert runtime.get_handle(plug_id) is None, "disabled row must lose handle"
    seen = []
    while True:
        try:
            seen.append(sub.get_nowait())
        except Exception:
            break
    types = [e.get("event") for e in seen]
    assert "device_status_changed" in types, f"got {types}"


def test_patch_label_only_does_not_rebuild_handle(client):
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        res = _post(client, "/api/effectors", {
            "label": "Old", "effector_type": "fan", "scope": "hub",
            "kasa_host": "192.0.2.40",
        })
    plug_id = res.get_json()["id"]
    original_handle = runtime.get_handle(plug_id)
    res = _patch(client, f"/api/effectors/{plug_id}", {"label": "New"})
    assert res.status_code == 200
    assert runtime.get_handle(plug_id) is original_handle, \
        "label-only change must NOT rebuild handle"


# ── Task 7: DELETE /api/effectors/<id> ──────────────────────────────────────

def test_delete_removes_db_row_runtime_handle_and_publishes_device_deleted(
        client, monkeypatch):
    from mlss_monitor import state as app_state
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug"):
        res = _post(client, "/api/effectors", {
            "label": "X", "effector_type": "fan", "scope": "hub",
            "kasa_host": "192.0.2.50",
        })
    plug_id = res.get_json()["id"]
    sub = app_state.event_bus.subscribe(replay=False)
    res = _delete(client, f"/api/effectors/{plug_id}")
    assert res.status_code == 200
    # Row gone.
    from mlss_monitor.effectors.store import get_smart_plug
    assert get_smart_plug(plug_id) is None
    # Runtime handle gone.
    assert runtime.get_handle(plug_id) is None
    # Event published.
    seen = []
    while True:
        try:
            seen.append(sub.get_nowait())
        except Exception:
            break
    assert any(e.get("event") == "device_deleted" for e in seen)


# ── Task 8: POST /api/effectors/<id>/reconnect ───────────────────────────────

def test_reconnect_rebuilds_handle_without_db_change(client):
    from mlss_monitor.effectors.store import get_smart_plug
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug",
               side_effect=lambda *a, **kw: __import__("unittest.mock", fromlist=["MagicMock"]).MagicMock()):
        res = _post(client, "/api/effectors", {
            "label": "X", "effector_type": "fan", "scope": "hub",
            "kasa_host": "192.0.2.60",
        })
    plug_id = res.get_json()["id"]
    old_handle = runtime.get_handle(plug_id)
    row_before = get_smart_plug(plug_id)
    with patch("mlss_monitor.effectors.runtime.KasaSmartPlug",
               side_effect=lambda *a, **kw: __import__("unittest.mock", fromlist=["MagicMock"]).MagicMock()):
        res = client.post(f"/api/effectors/{plug_id}/reconnect")
    assert res.status_code == 200
    new_handle = runtime.get_handle(plug_id)
    row_after = get_smart_plug(plug_id)
    assert new_handle is not old_handle, "reconnect must rebuild handle"
    # DB row must be identical (except updated_at which we ignore).
    row_before.pop("updated_at", None)
    row_after.pop("updated_at", None)
    assert row_before == row_after, "reconnect must NOT mutate DB"
