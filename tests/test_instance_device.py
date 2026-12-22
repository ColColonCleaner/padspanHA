# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The PadSpan device in Home Assistant: its sensors, buttons and the restart action (instance.py, button.py, T0389).

The owner: "it may need to create a device for the instance itself so that device can house the sensors and such
along with the actions. Like for example a restart option for pad span would be both accessible by calling the action
or by pressing a button on the padspan device in home assistant"."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

import pytest

from custom_components.padspan_ha import instance as I
from custom_components.padspan_ha.const import DATA_CALIBRATION, DOMAIN

ROOT = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha"


def _run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


class _Coord:
    def __init__(self, data=None, heldout=None, prefer_knn=False, receivers=3):
        self.data = data
        self._heldout = heldout
        self._prefer = prefer_knn
        self._scanner_positions = {f"s{i}": (0, 0, "f") for i in range(receivers)}

    def _prefer_knn_now(self):
        return self._prefer


def _hass(coord=None, points=None, entries=("e1",)):
    reloads: list[str] = []
    cfg = SimpleNamespace(async_entries=lambda d: [SimpleNamespace(entry_id=e) for e in entries],
                          async_schedule_reload=reloads.append)
    hass = SimpleNamespace(data={DOMAIN: {"presence_coordinator": coord}}, config_entries=cfg)
    if points is not None:
        hass.data[DOMAIN][DATA_CALIBRATION] = SimpleNamespace(data={"points": points})
    return hass, reloads


def test_the_device_is_one_service_device_for_the_instance() -> None:
    info = I.instance_device_info(SimpleNamespace(entry_id="e1"))
    assert info["identifiers"] == {(DOMAIN, "e1_instance")} and info["name"] == "PadSpan"
    assert "entry_type" in info
    # The device registry takes only an absolute URL or homeassistant://<path>; a bare "/padspan-ha" made Home
    # Assistant refuse every entity on the device (2026-12-16, fork 319b13f82).
    assert info["configuration_url"] == "homeassistant://padspan-ha"
    from urllib.parse import urlparse
    assert urlparse(info["configuration_url"]).scheme in ("http", "https", "homeassistant")


def test_the_readers() -> None:
    pts = [{"label": "[auto] Dryer"}, {"label": "[auto] Dryer"}, {"label": "Kitchen spot"}]
    data = {"a": {"_pinned": True, "anchor_drift_m": 1.0}, "b": {"_pinned": True, "anchor_drift_m": 3.0},
            "c": {"_pinned": True, "anchor_drift_m": 2.5}, "d": {"room": "Den"}}
    held = {"knn": {"median_error_m": 2.0, "rooms_right_pc": 64, "spots": 10},
            "spatial": {"median_error_m": 1.47, "rooms_right_pc": 70, "spots": 10, "room_spots": 9}}
    hass, _ = _hass(_Coord(data, held), pts)
    assert I.calibration_points(hass) == (3, {"taken_by_hand": 1, "automatic": 2})
    v, attrs = I.pinned_drift(hass)
    assert v == 2.5 and attrs["pinned"] == 3 and attrs["over_2m"] == 2 and attrs["worst"][0]["drift_m"] == 3.0
    assert I.positioning_error(hass)[0] == 1.47 and I.positioning_error(hass)[1]["method"] == "spatial"
    assert I.positioning_rooms_right(hass)[0] == 70
    hass.data[DOMAIN]["presence_coordinator"]._prefer = True
    assert I.positioning_error(hass)[0] == 2.0
    assert I.receivers_placed(hass) == (3, {})


def test_no_data_is_unknown_not_zero() -> None:
    hass, _ = _hass(_Coord(data={}, heldout=None))
    assert I.positioning_error(hass)[0] is None and I.pinned_drift(hass)[0] is None
    assert I.calibration_points(hass)[0] is None


def test_restart_reloads_the_entry() -> None:
    hass, reloads = _hass(_Coord())
    assert _run(I.async_restart(hass)) == "e1" and reloads == ["e1"]
    hass2, _ = _hass(_Coord(), entries=())
    from homeassistant.exceptions import HomeAssistantError
    with pytest.raises(HomeAssistantError):
        _run(I.async_restart(hass2))


def test_the_buttons_sit_on_the_device() -> None:
    from custom_components.padspan_ha import button as B
    hass, reloads = _hass(_Coord())
    entry = SimpleNamespace(entry_id="e1")
    added: list = []
    _run(B.async_setup_entry(hass, entry, added.extend))
    assert [b.unique_id for b in added] == ["e1_button_restart", "e1_button_capture_start", "e1_button_capture_stop"]
    assert all(b.device_info["identifiers"] == {(DOMAIN, "e1_instance")} for b in added)
    _run(added[0].async_press())
    assert reloads == ["e1"]


def test_the_instance_sensors_read_at_each_poll(monkeypatch) -> None:
    import sys
    monkeypatch.setattr(sys.modules["homeassistant.components.sensor"], "SensorStateClass",
                        SimpleNamespace(MEASUREMENT="measurement"), raising=False)
    from custom_components.padspan_ha import sensor as S
    data = {"a": {"_pinned": True, "anchor_drift_m": 1.04}, "b": {"_pinned": True, "anchor_drift_m": 3.0}}
    hass, _ = _hass(_Coord(data), [{"label": "Kitchen spot"}])
    entry = SimpleNamespace(entry_id="e1")
    made = {s[0]: S.PadSpanInstanceSensor(hass, entry, *s) for s in I.INSTANCE_SENSORS}
    assert made["pinned_drift"]._attr_native_value is None   # unknown until the first update
    for s in made.values():
        _run(s.async_update())
    assert made["pinned_drift"]._attr_native_value == 2.0 and made["pinned_drift"]._attr_native_unit_of_measurement == "m"
    assert made["calibration_points"]._attr_native_value == 1 and made["receivers_placed"]._attr_native_value == 3
    assert made["positioning_error"]._attr_native_value is None   # no held-out score yet
    assert all(s._attr_device_info["identifiers"] == {(DOMAIN, "e1_instance")} for s in made.values())
    assert made["pinned_drift"]._attr_should_poll is True


def test_wired_in() -> None:
    init = (ROOT / "__init__.py").read_text(encoding="utf-8")
    assert '"button"' in init and "async_restart" in init
    import yaml
    y = yaml.safe_load((ROOT / "services.yaml").read_text(encoding="utf-8"))
    assert "restart" in y
    assert "instance_device_info(entry)" in (ROOT / "binary_sensor.py").read_text(encoding="utf-8")
    assert "INSTANCE_SENSORS" in (ROOT / "sensor.py").read_text(encoding="utf-8")
