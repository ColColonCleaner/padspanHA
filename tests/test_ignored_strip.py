# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Ignore device removes every place an ignored device holds (ignored_strip.py, T0389).

An ignored key loses its pin in metres, its beacon on each plan and its calibration points, in either
key form, `ble:CC:FC:00:77:40:F2` or `CC:FC:00:77:40:F2`. An ignored device also takes its Home
Assistant name for the Ignored devices list (ws_objects.ha_names_by_address).
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import patch

from custom_components.padspan_ha import ignored_strip as S
from custom_components.padspan_ha import ws_objects as W
from custom_components.padspan_ha.const import DATA_CALIBRATION, DATA_MAPS, DATA_MODEL, DOMAIN


class _Model:
    def __init__(self, pins):
        self.pins = dict(pins)

    def beacon_positions_m(self):
        return dict(self.pins)

    async def async_remove_beacon_position_m(self, key):
        self.pins.pop(key, None)


class _Maps:
    def __init__(self, maps):
        self.data = {"maps": maps}
        self.saves = 0
        self.store = SimpleNamespace(async_save=self._save)

    async def async_remove_beacons(self, matches):
        from custom_components.padspan_ha.maps_store import MapsStore  # noqa: PLC0415
        return await MapsStore.async_remove_beacons(self, matches)

    async def _save(self, data):
        self.saves += 1


class _Cal:
    def __init__(self, points):
        self.data = {"points": points}

    async def async_delete_points(self, ids):
        before = len(self.data["points"])
        self.data["points"] = [p for p in self.data["points"] if p["id"] not in ids]
        return before - len(self.data["points"])


def _hass(model, maps, cal):
    return SimpleNamespace(data={DOMAIN: {DATA_MODEL: model, DATA_MAPS: maps, DATA_CALIBRATION: cal}})


def _house():
    model = _Model({"ble:CC:FC:00:77:40:F2": {"x_m": 1}, "ble:40:CA:63:6C:BA:70": {"x_m": 2}})
    maps = _Maps([
        {"id": "m1", "beacons": [{"key": "ble:CC:FC:00:77:40:F2"}, {"key": "ble:E2:4C:58:25:DE:D3"}, {"key": "ble:40:CA:63:6C:BA:70"}]},
        {"id": "m2", "beacons": [{"key": "ble:FE:74:1C:68:21:5E"}]},
    ])
    cal = _Cal([
        {"id": "p1", "device_id": "ble:CC:FC:00:77:40:F2"},
        {"id": "p2", "label": "cc:fc:00:77:40:f2"},
        {"id": "p3", "device_id": "ble:40:CA:63:6C:BA:70"},
        {"id": "p4", "device_id": "E2:4C:58:25:DE:D3"},
    ])
    return model, maps, cal


async def _backup(*a, **k):
    return "backup-1"


async def _no_backup(*a, **k):
    return None


def test_a_key_matches_in_either_form() -> None:
    assert S.norm_key("ble:cc:fc:00:77:40:f2") == S.norm_key("CC:FC:00:77:40:F2") == "CC:FC:00:77:40:F2"
    assert S.norm_keys(["", None, "ble:AA"]) == {"AA"}


def test_each_place_of_each_ignored_key_goes_and_the_rest_stays() -> None:
    model, maps, cal = _house()
    with patch("custom_components.padspan_ha.ws_backup._auto_backup", _backup):
        out = asyncio.run(S.async_strip_ignored(_hass(model, maps, cal), ["CC:FC:00:77:40:F2", "ble:E2:4C:58:25:DE:D3"]))
    assert out == {"pins": 1, "plan_beacons": 2, "points": 3}
    assert list(model.pins) == ["ble:40:CA:63:6C:BA:70"]
    assert [b["key"] for b in maps.data["maps"][0]["beacons"]] == ["ble:40:CA:63:6C:BA:70"]
    assert [p["id"] for p in cal.data["points"]] == ["p3"]
    assert maps.saves == 1


def test_with_no_backup_the_points_stay_and_the_pins_still_go() -> None:
    model, maps, cal = _house()
    with patch("custom_components.padspan_ha.ws_backup._auto_backup", _no_backup):
        out = asyncio.run(S.async_strip_ignored(_hass(model, maps, cal), ["CC:FC:00:77:40:F2"]))
    assert out == {"pins": 1, "plan_beacons": 1, "points": 0}
    assert len(cal.data["points"]) == 4


def test_a_second_run_removes_nothing_and_saves_nothing() -> None:
    model, maps, cal = _house()
    with patch("custom_components.padspan_ha.ws_backup._auto_backup", _backup):
        asyncio.run(S.async_strip_ignored(_hass(model, maps, cal), ["CC:FC:00:77:40:F2"]))
        saves = maps.saves
        out = asyncio.run(S.async_strip_ignored(_hass(model, maps, cal), ["CC:FC:00:77:40:F2"]))
    assert out == {"pins": 0, "plan_beacons": 0, "points": 0} and maps.saves == saves


def test_settings_set_and_the_start_run_it() -> None:
    from pathlib import Path  # noqa: PLC0415
    cc = Path(S.__file__).parent
    ws = (cc / "ws_settings.py").read_text(encoding="utf-8")
    assert 'await async_strip_ignored(hass, payload["excluded_objects"])' in ws
    init = (cc / "__init__.py").read_text(encoding="utf-8")
    assert "await async_strip_ignored(hass, _ex)" in init


def _dev(did, name, mac, by_user=None):
    return SimpleNamespace(id=did, name=name, name_by_user=by_user, manufacturer="", model="",
                           connections={("bluetooth", mac)}, identifiers=set(), config_entries=set())


def test_an_ignored_device_takes_its_home_assistant_name() -> None:
    names = W.ha_names_by_address([
        _dev("d1", "Climate - Refrigerator Level 1", "e2:4c:58:25:de:d3"),
        _dev("d2", "AA:BB:CC:DD:EE:FF", "AA:BB:CC:DD:EE:FF"),
        _dev("d3", "Sensor", "11:22:33:44:55:66", by_user="Freezer"),
    ])
    assert names == {"E2:4C:58:25:DE:D3": "Climate - Refrigerator Level 1", "11:22:33:44:55:66": "Freezer"}
    assert W.stored_name(None, None, "ble:E2:4C:58:25:DE:D3", names) == "Climate - Refrigerator Level 1"
