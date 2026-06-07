"""Env var MLSS_FAN_KASA_SMART_PLUG_IP is bootstrap-only.

It seeds the FIRST hub fan on a brand-new install, then never overwrites
DB rows on subsequent boots — even if the operator changes the env value.

After first boot, operators manage effectors via the topology UI or
PATCH /api/effectors rather than the env var.

Tests verify idempotency, non-destructive behaviour on IP changes, and
the no-op path when the env is unset.
"""
import sqlite3

import pytest

from database.init_db import create_db
from database.effectors_schema import _seed_existing_fan
from mlss_monitor.effectors.store import list_smart_plugs


# ---------------------------------------------------------------------------
# Shared fixture — fresh isolated DB + env set to 192.0.2.10
# ---------------------------------------------------------------------------

@pytest.fixture
def fresh(monkeypatch, tmp_path):
    """Create an isolated DB and monkeypatch FAN_KASA_SMART_PLUG_IP=192.0.2.10."""
    db = str(tmp_path / "t.db")
    import database.init_db as dbi
    monkeypatch.setattr(dbi, "DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.effectors.store.DB_FILE", db)
    # Patch the module-level attribute that _seed_existing_fan reads at
    # call-time; this must be set BEFORE create_db() is called.
    monkeypatch.setattr(
        "database.effectors_schema.FAN_KASA_SMART_PLUG_IP",
        "192.0.2.10",
    )
    create_db()
    yield db


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------

def test_seed_creates_row_on_brand_new_install(fresh):
    """A fresh install with the env var set must seed one hub-fan row."""
    rows = list_smart_plugs()
    assert any(r["kasa_host"] == "192.0.2.10" for r in rows), (
        "expected a hub fan row with kasa_host=192.0.2.10"
    )


def test_second_boot_with_same_env_does_not_create_duplicate(fresh, monkeypatch):
    """Calling _seed_existing_fan again with the same IP must be a no-op.

    The INSERT OR IGNORE on the unique kasa_host column ensures idempotency
    without any additional guard code.
    """
    monkeypatch.setattr(
        "database.effectors_schema.FAN_KASA_SMART_PLUG_IP",
        "192.0.2.10",
    )
    conn = sqlite3.connect(fresh)
    _seed_existing_fan(conn.cursor())
    conn.commit()
    conn.close()

    rows = list_smart_plugs()
    count = sum(1 for r in rows if r["kasa_host"] == "192.0.2.10")
    assert count == 1, (
        f"second seed must not create a duplicate row; found {count} row(s)"
    )


def test_changed_env_does_not_overwrite_existing_row(fresh, monkeypatch):
    """Changing the env to a new IP creates a new row but leaves the old one.

    This is the correct bootstrap behaviour: the old row (and its DB id,
    evaluated state, runtime handle) is never touched.  The new IP gets
    its own row, which the operator can then delete/manage via the UI.
    """
    monkeypatch.setattr(
        "database.effectors_schema.FAN_KASA_SMART_PLUG_IP",
        "192.0.2.99",
    )
    conn = sqlite3.connect(fresh)
    _seed_existing_fan(conn.cursor())
    conn.commit()
    conn.close()

    rows = list_smart_plugs()
    hosts = sorted(r["kasa_host"] for r in rows)
    # The original .10 row is untouched.
    assert "192.0.2.10" in hosts, "original .10 row must be preserved"
    # The new .99 IP was seeded as a distinct row.
    assert "192.0.2.99" in hosts, "new .99 IP must produce its own row"


def test_env_unset_creates_no_row(monkeypatch, tmp_path):
    """When the env var is absent, create_db must not insert any hub-fan row."""
    db = str(tmp_path / "t.db")
    import database.init_db as dbi
    monkeypatch.setattr(dbi, "DB_FILE", db)
    monkeypatch.setattr("mlss_monitor.effectors.store.DB_FILE", db)
    monkeypatch.setattr(
        "database.effectors_schema.FAN_KASA_SMART_PLUG_IP",
        None,
    )
    create_db()

    rows = list_smart_plugs()
    hub_fans = [r for r in rows
                if r["effector_type"] == "fan" and r["scope"] == "hub"]
    assert hub_fans == [], (
        f"no hub fan should be seeded when env is unset; got {hub_fans}"
    )
