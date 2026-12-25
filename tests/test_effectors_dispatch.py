"""Tests for ``mlss_monitor.effectors`` per-type controllers + registry.

Covers Phase 3 of the MLSS topology feature
(``docs/superpowers/plans/2026-05-22-mlss-topology.md``):

* :class:`EffectorController` ABC enforcement (Task 3.1)
* Per-type ``should_be_on()`` rule logic for every type registered in
  ``database.effectors_schema._EFFECTOR_TYPES`` (Tasks 3.2 + 3.3)
* Registry lookup parity with the canonical type list (Task 3.4 prereq)
* :class:`TestHubControllersReadCanonicalFieldNames` — regression
  guard against the 2026-05-31 production bug where every hub-scope
  controller read legacy field names (``temperature``, ``humidity``,
  ``tvoc``, ``eco2``, ``pm2_5``) that don't exist on the canonical
  :class:`mlss_monitor.data_sources.base.NormalisedReading` dataclass.
  The evaluator coerces the dataclass via :func:`dataclasses.asdict`,
  which surfaces the canonical column names (``temperature_c``,
  ``humidity_pct``, ``tvoc_ppb``, ``eco2_ppm``, ``pm25_ug_m3``). If
  the controllers don't read those names, every rule sees None →
  defaults to 0 → fan stays off at 26°C. This class exercises every
  hub-scope controller against the actual NormalisedReading shape.

Pure unit tests — no DB, no Flask, no asyncio. The evaluator-loop tests
that DO need the rest of the stack live in ``test_effector_evaluator.py``.
"""
from __future__ import annotations

import pytest


# ── Task 3.1: EffectorController ABC ───────────────────────────────────────


class TestEffectorControllerABC:
    def test_abc_cannot_be_instantiated_directly(self):
        from mlss_monitor.effectors.base import EffectorController
        with pytest.raises(TypeError):
            EffectorController()  # pylint: disable=abstract-class-instantiated

    def test_subclass_missing_should_be_on_cannot_instantiate(self):
        from mlss_monitor.effectors.base import EffectorController, Scope

        # This deliberately incomplete subclass exercises ABC enforcement.
        class BrokenCtrl(EffectorController):  # pylint: disable=abstract-method
            effector_type = "broken"

            @classmethod
            def compatible_scopes(cls):
                return {Scope.HUB}

        with pytest.raises(TypeError):
            BrokenCtrl()  # pylint: disable=abstract-class-instantiated

    def test_concrete_subclass_with_both_methods_instantiates(self):
        from mlss_monitor.effectors.base import EffectorController, Scope

        class GoodCtrl(EffectorController):
            effector_type = "good"

            def should_be_on(self, reading, rules):
                return False

            @classmethod
            def compatible_scopes(cls):
                return {Scope.HUB}

        instance = GoodCtrl()
        assert instance.should_be_on({}, {}) is False
        assert Scope.HUB in GoodCtrl.compatible_scopes()


# ── Task 3.2: Fan controller — wraps existing four-rule FanController ─────


class TestFanController:
    """Fan wraps Temperature/TVOC/Humidity/PM25 rules — any vote = ON."""

    def _reading(self, **kw):
        # Canonical NormalisedReading field names — see the
        # TestHubControllersReadCanonicalFieldNames docstring + the
        # 2026-05-31 incident note for why these aren't the short
        # legacy names (``temperature`` etc.) the controllers used
        # to read.
        base = {
            "temperature_c": 18.0,
            "humidity_pct":  50.0,
            "eco2_ppm":      400,
            "tvoc_ppb":      100,
            "pm25_ug_m3":    None,
        }
        base.update(kw)
        return base

    def _rules(self, **kw):
        # Mirror the seed defaults the migration writes for the legacy fan.
        base = {
            "tvoc_max":         500,
            "temp_max":         20.0,
            "humidity_max":     70.0,
            "pm25_max":         25.0,
            "temp_enabled":     True,
            "tvoc_enabled":     True,
            "humidity_enabled": False,
            "pm25_enabled":     False,
        }
        base.update(kw)
        return base

    def test_should_be_on_when_temp_exceeds_max(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        assert ctrl.should_be_on(
            self._reading(temperature_c=25.0), self._rules(temp_max=20.0),
        ) is True

    def test_should_be_off_when_all_within_range(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        assert ctrl.should_be_on(
            self._reading(temperature_c=18.0, tvoc=100), self._rules(),
        ) is False

    def test_should_be_on_when_tvoc_exceeds(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        assert ctrl.should_be_on(
            self._reading(tvoc_ppb=600), self._rules(tvoc_max=500),
        ) is True

    def test_humidity_rule_off_by_default(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        # humidity high but humidity_enabled=False (default) → no opinion
        assert ctrl.should_be_on(
            self._reading(humidity_pct=90.0), self._rules(),
        ) is False

    def test_humidity_rule_engaged_when_enabled(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        assert ctrl.should_be_on(
            self._reading(humidity_pct=90.0),
            self._rules(humidity_enabled=True, humidity_max=70.0),
        ) is True

    def test_pm25_rule_engaged_when_enabled(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        assert ctrl.should_be_on(
            self._reading(pm25_ug_m3=42.5),
            self._rules(pm25_enabled=True, pm25_max=25.0),
        ) is True

    def test_compatible_scopes_is_hub_only(self):
        from mlss_monitor.effectors.fan import Fan
        from mlss_monitor.effectors.base import Scope
        assert Fan.compatible_scopes() == {Scope.HUB}


class TestFanCarbonFilterController:
    """FanCarbonFilter — same rule semantics as Fan for v1.

    v2 will layer a 5-minute min-on protection on top so the filter
    media isn't whipsawed; for v1 we leave that as a TODO so the
    evaluator doesn't break unit-test isolation.
    """

    def test_should_be_on_when_temp_exceeds_max(self):
        from mlss_monitor.effectors.fan import FanCarbonFilter
        ctrl = FanCarbonFilter()
        reading = {"temperature_c": 25.0, "humidity_pct": 50.0, "tvoc_ppb": 100}
        rules = {"temp_max": 20.0, "tvoc_max": 500,
                 "humidity_max": 70.0, "pm25_max": 25.0,
                 "temp_enabled": True, "tvoc_enabled": True,
                 "humidity_enabled": False, "pm25_enabled": False}
        assert ctrl.should_be_on(reading, rules) is True

    def test_compatible_scopes_is_hub_only(self):
        from mlss_monitor.effectors.fan import FanCarbonFilter
        from mlss_monitor.effectors.base import Scope
        assert FanCarbonFilter.compatible_scopes() == {Scope.HUB}


class TestCirculationFanController:
    """CirculationFan — same rule semantics as Fan for v1."""

    def test_should_be_on_when_temp_exceeds_max(self):
        from mlss_monitor.effectors.fan import CirculationFan
        ctrl = CirculationFan()
        reading = {"temperature_c": 25.0, "humidity_pct": 50.0, "tvoc_ppb": 100}
        rules = {"temp_max": 20.0, "tvoc_max": 500,
                 "humidity_max": 70.0, "pm25_max": 25.0,
                 "temp_enabled": True, "tvoc_enabled": True,
                 "humidity_enabled": False, "pm25_enabled": False}
        assert ctrl.should_be_on(reading, rules) is True

    def test_compatible_scopes_is_hub_only(self):
        from mlss_monitor.effectors.fan import CirculationFan
        from mlss_monitor.effectors.base import Scope
        assert CirculationFan.compatible_scopes() == {Scope.HUB}


# ── Task 3.3a: WholeRoomHeater + HeatPad ──────────────────────────────────


class TestWholeRoomHeater:
    """Hub-scope: ON when ``temperature`` < target.

    Grow-scope: would read ``air_temp_c`` but WholeRoomHeater is
    hub-only by the COMPATIBLE_SCOPES matrix, so we only exercise
    the hub path here (``temperature``).
    """

    def test_on_when_temp_below_target(self):
        from mlss_monitor.effectors.heater import WholeRoomHeater
        ctrl = WholeRoomHeater()
        assert ctrl.should_be_on(
            {"temperature_c": 15.0}, {"target": 20.0},
        ) is True

    def test_off_when_temp_above_target(self):
        from mlss_monitor.effectors.heater import WholeRoomHeater
        ctrl = WholeRoomHeater()
        assert ctrl.should_be_on(
            {"temperature_c": 22.0}, {"target": 20.0},
        ) is False

    def test_off_at_exact_target(self):
        from mlss_monitor.effectors.heater import WholeRoomHeater
        ctrl = WholeRoomHeater()
        assert ctrl.should_be_on(
            {"temperature_c": 20.0}, {"target": 20.0},
        ) is False

    def test_grow_scope_reads_air_temp_c_field(self):
        """Defensive: if a hub heater ever sees a grow-shape reading it
        should still degrade gracefully by reading air_temp_c."""
        from mlss_monitor.effectors.heater import WholeRoomHeater
        ctrl = WholeRoomHeater()
        assert ctrl.should_be_on(
            {"air_temp_c": 15.0}, {"target": 20.0},
        ) is True

    def test_compatible_scopes_is_hub_only(self):
        from mlss_monitor.effectors.heater import WholeRoomHeater
        from mlss_monitor.effectors.base import Scope
        assert WholeRoomHeater.compatible_scopes() == {Scope.HUB}


class TestHeatPad:
    """Grow-only: ON when ``soil_temp_c`` < target; falls back to
    ``air_temp_c`` when no soil probe is present."""

    def test_on_when_soil_temp_below_target(self):
        from mlss_monitor.effectors.heater import HeatPad
        ctrl = HeatPad()
        assert ctrl.should_be_on(
            {"soil_temp_c": 12.0, "air_temp_c": 22.0},
            {"target": 18.0},
        ) is True

    def test_off_when_soil_temp_above_target(self):
        from mlss_monitor.effectors.heater import HeatPad
        ctrl = HeatPad()
        assert ctrl.should_be_on(
            {"soil_temp_c": 22.0, "air_temp_c": 15.0},
            {"target": 18.0},
        ) is False

    def test_falls_back_to_air_temp_when_no_soil_probe(self):
        """Graceful degradation: missing soil_temp_c → use air_temp_c."""
        from mlss_monitor.effectors.heater import HeatPad
        ctrl = HeatPad()
        # soil_temp_c missing → fall back to air_temp_c=15 < target=18 → ON
        assert ctrl.should_be_on(
            {"air_temp_c": 15.0},
            {"target": 18.0},
        ) is True
        # air_temp_c above target → OFF
        assert ctrl.should_be_on(
            {"air_temp_c": 22.0},
            {"target": 18.0},
        ) is False

    def test_off_when_no_temperature_at_all(self):
        """No readings at all → cannot decide → safe default OFF."""
        from mlss_monitor.effectors.heater import HeatPad
        ctrl = HeatPad()
        assert ctrl.should_be_on({}, {"target": 18.0}) is False

    def test_compatible_scopes_is_grow_only(self):
        from mlss_monitor.effectors.heater import HeatPad
        from mlss_monitor.effectors.base import Scope
        assert HeatPad.compatible_scopes() == {Scope.GROW_UNIT}


# ── Task 3.3b: AC controller ───────────────────────────────────────────────


class TestACController:
    """AC — ON when temp > target.

    v1 explicitly skips the 5-minute min-off compressor protection
    that real AC units need: that needs runtime state the evaluator
    doesn't expose. The min-off enforcement is a v2 TODO; this test
    suite documents the v1 behaviour so a future regression doesn't
    silently re-introduce the gap.
    """

    def test_on_when_temp_above_target(self):
        from mlss_monitor.effectors.ac import AC
        ctrl = AC()
        assert ctrl.should_be_on(
            {"temperature_c": 28.0}, {"target": 22.0},
        ) is True

    def test_off_when_temp_below_target(self):
        from mlss_monitor.effectors.ac import AC
        ctrl = AC()
        assert ctrl.should_be_on(
            {"temperature_c": 18.0}, {"target": 22.0},
        ) is False

    def test_off_at_exact_target(self):
        from mlss_monitor.effectors.ac import AC
        ctrl = AC()
        assert ctrl.should_be_on(
            {"temperature_c": 22.0}, {"target": 22.0},
        ) is False

    def test_off_when_no_target_set(self):
        from mlss_monitor.effectors.ac import AC
        ctrl = AC()
        assert ctrl.should_be_on({"temperature_c": 28.0}, {}) is False

    def test_min_off_compressor_protection_not_enforced_in_v1(self):
        """Regression guard for the documented v1 limitation.

        Calling should_be_on twice in quick succession with the same
        hot reading must return True both times — v1 has no runtime
        memory of "we just switched off, give the compressor 5 min".
        That memory belongs to the evaluator scheduler in v2.
        """
        from mlss_monitor.effectors.ac import AC
        ctrl = AC()
        reading = {"temperature_c": 28.0}
        rules = {"target": 22.0}
        # Two back-to-back calls; v1 has no min-off state so both vote ON.
        assert ctrl.should_be_on(reading, rules) is True
        assert ctrl.should_be_on(reading, rules) is True

    def test_compatible_scopes_is_hub_only(self):
        from mlss_monitor.effectors.ac import AC
        from mlss_monitor.effectors.base import Scope
        assert AC.compatible_scopes() == {Scope.HUB}


# ── Task 3.3c: Humidifier / Dehumidifier ──────────────────────────────────


class TestHumidifierController:
    """Humidifier — ON when humidity < target."""

    def test_on_when_humidity_below_target(self):
        from mlss_monitor.effectors.humidity import Humidifier
        ctrl = Humidifier()
        assert ctrl.should_be_on(
            {"humidity_pct": 40.0}, {"target": 60.0},
        ) is True

    def test_off_when_humidity_above_target(self):
        from mlss_monitor.effectors.humidity import Humidifier
        ctrl = Humidifier()
        assert ctrl.should_be_on(
            {"humidity_pct": 70.0}, {"target": 60.0},
        ) is False

    def test_off_at_exact_target(self):
        from mlss_monitor.effectors.humidity import Humidifier
        ctrl = Humidifier()
        assert ctrl.should_be_on(
            {"humidity_pct": 60.0}, {"target": 60.0},
        ) is False

    def test_off_when_humidity_missing(self):
        from mlss_monitor.effectors.humidity import Humidifier
        ctrl = Humidifier()
        assert ctrl.should_be_on({}, {"target": 60.0}) is False

    def test_compatible_scopes_includes_hub_and_grow(self):
        from mlss_monitor.effectors.humidity import Humidifier
        from mlss_monitor.effectors.base import Scope
        scopes = Humidifier.compatible_scopes()
        assert Scope.HUB in scopes
        assert Scope.GROW_UNIT in scopes


class TestDehumidifierController:
    """Dehumidifier — ON when humidity > target."""

    def test_on_when_humidity_above_target(self):
        from mlss_monitor.effectors.humidity import Dehumidifier
        ctrl = Dehumidifier()
        assert ctrl.should_be_on(
            {"humidity_pct": 80.0}, {"target": 60.0},
        ) is True

    def test_off_when_humidity_below_target(self):
        from mlss_monitor.effectors.humidity import Dehumidifier
        ctrl = Dehumidifier()
        assert ctrl.should_be_on(
            {"humidity_pct": 50.0}, {"target": 60.0},
        ) is False

    def test_off_at_exact_target(self):
        from mlss_monitor.effectors.humidity import Dehumidifier
        ctrl = Dehumidifier()
        assert ctrl.should_be_on(
            {"humidity_pct": 60.0}, {"target": 60.0},
        ) is False

    def test_compatible_scopes_is_hub_only(self):
        from mlss_monitor.effectors.humidity import Dehumidifier
        from mlss_monitor.effectors.base import Scope
        assert Dehumidifier.compatible_scopes() == {Scope.HUB}


# ── Task 3.3d: LightSupplementary controller ──────────────────────────────


class TestLightSupplementary:
    """Schedule-driven: ON when current UTC hour falls in any range.

    Rule shape: ``{"schedule": [{"start_hr": 6, "end_hr": 18}, ...]}``.
    Multiple ranges allow split photoperiods (rare but cheap to support).
    Sensor reading isn't consulted — schedule is the only input.
    """

    def test_on_when_hour_inside_range(self, monkeypatch):
        import mlss_monitor.effectors.light as lm
        from mlss_monitor.effectors.light import LightSupplementary

        class _FakeDT:
            @classmethod
            def utcnow(cls):
                # Anchor at 10:00 UTC for deterministic test.
                from datetime import datetime
                return datetime(2026, 5, 22, 10, 0, 0)

        monkeypatch.setattr(lm, "datetime", _FakeDT)
        ctrl = LightSupplementary()
        assert ctrl.should_be_on(
            {}, {"schedule": [{"start_hr": 6, "end_hr": 18}]},
        ) is True

    def test_off_when_hour_outside_range(self, monkeypatch):
        import mlss_monitor.effectors.light as lm
        from mlss_monitor.effectors.light import LightSupplementary

        class _FakeDT:
            @classmethod
            def utcnow(cls):
                from datetime import datetime
                return datetime(2026, 5, 22, 22, 0, 0)

        monkeypatch.setattr(lm, "datetime", _FakeDT)
        ctrl = LightSupplementary()
        assert ctrl.should_be_on(
            {}, {"schedule": [{"start_hr": 6, "end_hr": 18}]},
        ) is False

    def test_on_when_in_any_of_multiple_ranges(self, monkeypatch):
        import mlss_monitor.effectors.light as lm
        from mlss_monitor.effectors.light import LightSupplementary

        class _FakeDT:
            @classmethod
            def utcnow(cls):
                from datetime import datetime
                return datetime(2026, 5, 22, 23, 0, 0)

        monkeypatch.setattr(lm, "datetime", _FakeDT)
        ctrl = LightSupplementary()
        # 23:00 falls in the late evening boost range
        assert ctrl.should_be_on(
            {},
            {"schedule": [
                {"start_hr": 6,  "end_hr": 10},
                {"start_hr": 22, "end_hr": 24},
            ]},
        ) is True

    def test_off_when_no_schedule_set(self):
        from mlss_monitor.effectors.light import LightSupplementary
        ctrl = LightSupplementary()
        assert ctrl.should_be_on({}, {}) is False

    def test_off_when_schedule_is_empty_list(self):
        from mlss_monitor.effectors.light import LightSupplementary
        ctrl = LightSupplementary()
        assert ctrl.should_be_on({}, {"schedule": []}) is False

    def test_compatible_scopes_includes_hub_and_grow(self):
        from mlss_monitor.effectors.light import LightSupplementary
        from mlss_monitor.effectors.base import Scope
        scopes = LightSupplementary.compatible_scopes()
        assert Scope.HUB in scopes
        assert Scope.GROW_UNIT in scopes


# ── Task 3.3e: Generic + CO2Injector (manual-only) ────────────────────────


class TestGenericController:
    """Manual-only: should_be_on always returns False so the evaluator
    never tries to drive it; operator drives it via /api/effectors/<id>/state."""

    def test_always_returns_false(self):
        from mlss_monitor.effectors.generic import Generic
        ctrl = Generic()
        # Even an extreme reading + populated rules shouldn't fire.
        assert ctrl.should_be_on(
            {"temperature_c": 99.0, "humidity_pct": 99.0, "tvoc_ppb": 99999},
            {"target": 0.0, "schedule": [{"start_hr": 0, "end_hr": 24}]},
        ) is False

    def test_compatible_scopes_includes_hub_and_grow(self):
        from mlss_monitor.effectors.generic import Generic
        from mlss_monitor.effectors.base import Scope
        scopes = Generic.compatible_scopes()
        assert Scope.HUB in scopes
        assert Scope.GROW_UNIT in scopes


class TestCO2InjectorController:
    """Manual-only for v1 — operator drives it; evaluator never fires."""

    def test_always_returns_false(self):
        from mlss_monitor.effectors.generic import CO2Injector
        ctrl = CO2Injector()
        assert ctrl.should_be_on(
            {"eco2_ppm": 200, "temperature_c": 22.0}, {"target": 800},
        ) is False

    def test_compatible_scopes_is_hub_only(self):
        from mlss_monitor.effectors.generic import CO2Injector
        from mlss_monitor.effectors.base import Scope
        assert CO2Injector.compatible_scopes() == {Scope.HUB}


# ── 2026-05-31 regression: hub controllers must read canonical names ──────


class TestHubControllersReadCanonicalFieldNames:
    """Every hub-scope controller MUST read the canonical NormalisedReading
    field names that hot_tier.snapshot() actually emits.

    See module docstring for the production incident this guards against.
    The test passes a dict shaped exactly like
    ``dataclasses.asdict(NormalisedReading(...))`` and asserts each
    controller sees the values and votes accordingly.

    Catches regressions where someone "fixes" a controller back to the
    legacy short names (``temperature`` etc.) without realising the
    evaluator's reading dict uses ``temperature_c`` / ``humidity_pct`` /
    ``tvoc_ppb`` / ``eco2_ppm`` / ``pm25_ug_m3``.
    """

    def _canonical_reading(self, **overrides) -> dict:
        """Dict shaped like dataclasses.asdict(NormalisedReading(...))."""
        from datetime import datetime, timezone
        base = {
            "timestamp":     datetime.now(timezone.utc),
            "source":        "test",
            "tvoc_ppb":      100,
            "eco2_ppm":      400,
            "temperature_c": 18.0,
            "humidity_pct":  50.0,
            "pm1_ug_m3":     None,
            "pm25_ug_m3":    None,
            "pm10_ug_m3":    None,
            "co_ppb":        None,
            "no2_ppb":       None,
            "nh3_ppb":       None,
        }
        base.update(overrides)
        return base

    def test_fan_reads_temperature_c(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        reading = self._canonical_reading(temperature_c=25.0)
        rules = {"temp_max": 20.0, "temp_enabled": True, "tvoc_max": 9999,
                 "tvoc_enabled": True, "humidity_enabled": False,
                 "pm25_enabled": False}
        assert ctrl.should_be_on(reading, rules) is True, (
            "Fan must read 'temperature_c' (canonical NormalisedReading "
            "field), not 'temperature' (legacy). Saw temperature_c=25.0 "
            "vs temp_max=20.0 but controller voted OFF — field-name "
            "mismatch regressed."
        )

    def test_fan_reads_humidity_pct(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        reading = self._canonical_reading(humidity_pct=90.0)
        rules = {"temp_max": 99, "temp_enabled": True, "tvoc_max": 9999,
                 "tvoc_enabled": True, "humidity_enabled": True,
                 "humidity_max": 70.0, "pm25_enabled": False}
        assert ctrl.should_be_on(reading, rules) is True

    def test_fan_reads_tvoc_ppb(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        reading = self._canonical_reading(tvoc_ppb=600)
        rules = {"temp_max": 99, "temp_enabled": True, "tvoc_max": 500,
                 "tvoc_enabled": True, "humidity_enabled": False,
                 "pm25_enabled": False}
        assert ctrl.should_be_on(reading, rules) is True

    def test_fan_reads_pm25_ug_m3(self):
        from mlss_monitor.effectors.fan import Fan
        ctrl = Fan()
        reading = self._canonical_reading(pm25_ug_m3=42.5)
        rules = {"temp_max": 99, "temp_enabled": True, "tvoc_max": 9999,
                 "tvoc_enabled": True, "humidity_enabled": False,
                 "pm25_enabled": True, "pm25_max": 25.0}
        assert ctrl.should_be_on(reading, rules) is True

    def test_ac_reads_temperature_c(self):
        from mlss_monitor.effectors.ac import AC
        ctrl = AC()
        reading = self._canonical_reading(temperature_c=28.0)
        assert ctrl.should_be_on(reading, {"target": 22.0}) is True

    def test_humidifier_reads_humidity_pct(self):
        from mlss_monitor.effectors.humidity import Humidifier
        ctrl = Humidifier()
        reading = self._canonical_reading(humidity_pct=40.0)
        assert ctrl.should_be_on(reading, {"target": 60.0}) is True

    def test_dehumidifier_reads_humidity_pct(self):
        from mlss_monitor.effectors.humidity import Dehumidifier
        ctrl = Dehumidifier()
        reading = self._canonical_reading(humidity_pct=80.0)
        assert ctrl.should_be_on(reading, {"target": 60.0}) is True

    def test_whole_room_heater_reads_temperature_c(self):
        from mlss_monitor.effectors.heater import WholeRoomHeater
        ctrl = WholeRoomHeater()
        reading = self._canonical_reading(temperature_c=15.0)
        assert ctrl.should_be_on(reading, {"target": 20.0}) is True


# ── Task 3.4: Registry ─────────────────────────────────────────────────────


def _all_known_effector_types():
    from database.effectors_schema import _EFFECTOR_TYPES
    return _EFFECTOR_TYPES


class TestControllerRegistry:
    """The registry must resolve every type from the canonical list."""

    def test_unknown_type_returns_none(self):
        from mlss_monitor.effectors.registry import controller_for
        assert controller_for("spaceship") is None

    def test_returns_class_not_instance(self):
        """controller_for returns the class so the evaluator instantiates
        per tick — keeps any future per-instance state local to the tick."""
        from mlss_monitor.effectors.registry import controller_for
        from mlss_monitor.effectors.fan import Fan
        cls = controller_for("fan")
        assert cls is Fan
        # Quick sanity check: instantiation works.
        assert isinstance(cls(), Fan)

    @pytest.mark.parametrize("etype", _all_known_effector_types())
    def test_every_known_type_resolves(self, etype):
        """Parity guard: any addition to _EFFECTOR_TYPES must come with a
        registry entry, or the evaluator will silently skip it."""
        from mlss_monitor.effectors.registry import controller_for
        cls = controller_for(etype)
        assert cls is not None, (
            f"No registry entry for effector_type {etype!r} — add one to "
            "mlss_monitor/effectors/registry.py::_REGISTRY"
        )
        # Class's own effector_type string should match the registry key.
        assert cls.effector_type == etype
