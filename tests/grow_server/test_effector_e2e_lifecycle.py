"""End-to-end effector lifecycle: create → edit label → edit host →
reconnect → disable → re-enable → delete.

Tests both the DB row state and the runtime registry handle at every step,
plus the SSE events the API must publish.  Mirrors the fixture pattern from
``test_effector_api_mutations.py`` — a minimal Flask app with an isolated
tmp-path DB and a real EventBus.

IP addresses use 192.0.2.0/24 (RFC 5737 documentation range) — never real
LAN addresses.
"""
import queue

import pytest
from unittest.mock import patch, MagicMock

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
    """Isolated Flask test client with a fresh DB and a live EventBus."""
    db = str(tmp_path / "test.db")
    import database.init_db as dbi

    monkeypatch.setattr(dbi, "DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.effectors.store.DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.routes.api_effectors_v2.DB_FILE", db)
    create_db()
    runtime._reset_for_test()

    from flask import Flask
    from mlss_monitor.routes.api_effectors_v2 import api_effectors_v2_bp
    from mlss_monitor import state as app_state
    from mlss_monitor.event_bus import EventBus

    app = Flask(__name__)
    app.config["SECRET_KEY"] = "test"
    app.config["TESTING"] = True
    app.register_blueprint(api_effectors_v2_bp)

    bus = EventBus(max_history=50)
    monkeypatch.setattr(app_state, "event_bus", bus, raising=False)

    with app.test_client() as flask_client:
        _login(flask_client)
        yield flask_client

    runtime._reset_for_test()


# ── Full lifecycle ────────────────────────────────────────────────────────────

def test_full_lifecycle(client):
    """Full effector lifecycle through the API, asserting DB + runtime at each step.

    Steps:
      1. CREATE  — row + handle created, device_created SSE published
      2. EDIT label  — DB label updated, handle identity preserved
      3. EDIT host   — DB host updated, handle rebuilt (new object)
      4. RECONNECT   — handle rebuilt, DB row unchanged
      5. DISABLE     — handle dropped, device_status_changed SSE published
      6. RE-ENABLE   — handle rebuilt
      7. DELETE      — row + handle both gone
    """
    from mlss_monitor.effectors.store import get_smart_plug
    from mlss_monitor import state as app_state

    sub = app_state.event_bus.subscribe(replay=False)
    events_seen: list = []

    def drain() -> None:
        """Flush all pending events from the subscription queue into events_seen."""
        while True:
            try:
                events_seen.append(sub.get_nowait())
            except queue.Empty:
                break

    # Every call to the mocked KasaSmartPlug constructor returns a fresh
    # MagicMock instance so identity comparisons (is / is not) work correctly.
    with patch(
        "mlss_monitor.effectors.runtime.KasaSmartPlug",
        side_effect=lambda *a, **kw: MagicMock(),
    ):
        # ── 1. CREATE ─────────────────────────────────────────────────────────
        res = client.post("/api/effectors", json={
            "label": "Lifecycle Fan",
            "effector_type": "fan",
            "scope": "hub",
            "kasa_host": "192.0.2.77",
        })
        assert res.status_code in (200, 201), res.get_data(as_text=True)
        pid = res.get_json()["id"]

        row = get_smart_plug(pid)
        assert row is not None, "CREATE must produce a DB row"
        assert row["label"] == "Lifecycle Fan"
        assert row["kasa_host"] == "192.0.2.77"

        assert runtime.get_handle(pid) is not None, (
            "CREATE must add a handle to the runtime registry"
        )

        drain()
        event_types = [e.get("event") for e in events_seen]
        assert "device_created" in event_types, (
            f"expected device_created SSE; got {event_types}"
        )

        # ── 2. EDIT label only — handle must NOT rebuild ──────────────────────
        h_before = runtime.get_handle(pid)

        res = client.patch(f"/api/effectors/{pid}", json={"label": "Renamed Fan"})
        assert res.status_code == 200

        assert runtime.get_handle(pid) is h_before, (
            "label-only PATCH must not rebuild the runtime handle"
        )
        assert get_smart_plug(pid)["label"] == "Renamed Fan"

        # ── 3. EDIT host — handle MUST rebuild ───────────────────────────────
        res = client.patch(f"/api/effectors/{pid}", json={"kasa_host": "192.0.2.78"})
        assert res.status_code == 200

        assert runtime.get_handle(pid) is not h_before, (
            "kasa_host PATCH must rebuild the runtime handle"
        )
        assert get_smart_plug(pid)["kasa_host"] == "192.0.2.78"

        # ── 4. RECONNECT — handle rebuilds, DB row unchanged ─────────────────
        h_before = runtime.get_handle(pid)
        row_before = get_smart_plug(pid)

        res = client.post(f"/api/effectors/{pid}/reconnect")
        assert res.status_code == 200

        assert runtime.get_handle(pid) is not h_before, (
            "reconnect must rebuild the runtime handle"
        )
        row_after = get_smart_plug(pid)
        row_before.pop("updated_at", None)
        row_after.pop("updated_at", None)
        assert row_before == row_after, "reconnect must not mutate the DB row"

        # ── 5. DISABLE — handle dropped, device_status_changed published ──────
        res = client.patch(f"/api/effectors/{pid}", json={"is_enabled": False})
        assert res.status_code == 200

        assert runtime.get_handle(pid) is None, (
            "disabled effector must not have a runtime handle"
        )
        assert not get_smart_plug(pid)["is_enabled"], "DB row must reflect disabled state"

        events_seen.clear()
        drain()
        status_events = [e.get("event") for e in events_seen]
        assert "device_status_changed" in status_events, (
            f"expected device_status_changed after disable; got {status_events}"
        )

        # ── 6. RE-ENABLE — handle rebuilt ─────────────────────────────────────
        res = client.patch(f"/api/effectors/{pid}", json={"is_enabled": True})
        assert res.status_code == 200

        assert runtime.get_handle(pid) is not None, (
            "re-enabled effector must have a runtime handle"
        )
        assert get_smart_plug(pid)["is_enabled"], "DB row must reflect enabled state"

        # ── 7. DELETE — row + handle both gone ───────────────────────────────
        res = client.delete(f"/api/effectors/{pid}")
        assert res.status_code == 200

        assert get_smart_plug(pid) is None, "deleted effector must not appear in DB"
        assert runtime.get_handle(pid) is None, (
            "deleted effector must not have a runtime handle"
        )
