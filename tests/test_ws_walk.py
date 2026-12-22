# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The websocket commands of the AR walk (T0389): the whole chain from the first command to the points in the store.

A walk is opened, the Bluetooth recorder's sink gets the beacon's readings, the page sends the clock, the poses and the pins, and a
save stores the points; the undo takes them out. The recorder, the presence coordinator and the model are stand-ins.
"""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from unittest.mock import MagicMock

from custom_components.padspan_ha import ws_walk as WW
from custom_components.padspan_ha.const import DATA_CALIBRATION, DATA_MODEL, DATA_SETTINGS, DOMAIN
from custom_components.padspan_ha.settings_store import DEFAULT_SETTINGS
from tests.test_room_walk import EXISTING, _store

BEACON = "D0:AD:5A:5A:5A:12"


class _Fabric:
    def floors_status(self):
        return {"ground": {"rooms": 1}, "up": {"rooms": 1}}


class _Model:
    fabric = _Fabric()

    def floor_base_elevations_m(self):
        return {"ground": 0.0, "up": 2.8}

    def room_geometry_m(self):
        return {"Lounge": {"type": "poly", "floor_id": "ground", "points_m": [[0, 0], [8, 0], [8, 3], [0, 3]]},
                "Loft": {"type": "poly", "floor_id": "up", "points_m": [[0, 0], [8, 0], [8, 3], [0, 3]]}}

    def room_meta(self):
        return {}


class _Live:
    def __init__(self):
        self.sinks = []

    def add_walk_sink(self, sink):
        self.sinks.append(sink)
        return lambda: self.sinks.remove(sink)

    def hear(self, address, t, source, rssi):
        for s in list(self.sinks):
            s(address, t, source, rssi)


def _world(live=True):
    st = SimpleNamespace(data={**DEFAULT_SETTINGS})
    cal = _store(EXISTING)
    cal._model = _Model()
    cal.hass = SimpleNamespace(data={DOMAIN: {DATA_SETTINGS: st}})
    coord = SimpleNamespace(heldout_rerun=MagicMock(return_value=3))
    bl = _Live() if live else None
    data = {DATA_SETTINGS: st, DATA_CALIBRATION: cal, DATA_MODEL: _Model(), "presence_coordinator": coord}
    if bl is not None:
        data["bluetooth_live"] = bl
    return SimpleNamespace(data={DOMAIN: data}), cal, bl, coord


def _conn():
    return MagicMock(user=SimpleNamespace(is_admin=True))


def _call(handler, hass, **msg):
    conn = _conn()
    asyncio.run(handler(hass, conn, {"id": 1, **msg}))
    return conn


def _ok(conn):
    assert conn.send_error.call_count == 0, conn.send_error.call_args
    return conn.send_result.call_args.args[1]


def _err(conn):
    assert conn.send_result.call_count == 0, conn.send_result.call_args
    return conn.send_error.call_args.args[1]


def _walk(hass, bl):
    """A walk of 10 s along x at 0.5 m/s on the ground floor, from three receivers, with its clock and its pins."""
    wid = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON], device_id="phone"))["walk_id"]
    for i in range(100):
        for src, base in (("rx1", -60.0), ("rx2", -70.0), ("rx3", -75.0)):
            bl.hear(BEACON, 100.0 + 0.1 * i + 0.05, src, base - 0.02 * i)
        bl.hear("D0:AD:5A:5A:5A:99", 100.0 + 0.1 * i, "rx1", -40.0)
    _ok(_call(WW.ws_walk_poses, hass, walk_id=wid, poses=[{"t": 0.1 * i, "ax": 0.05 * i, "ay": 1.4, "az": 0.0} for i in range(101)]))
    _ok(_call(WW.ws_walk_clock, hass, walk_id=wid, exchanges=[[0.0, 100.0, 0.0], [1.0, 101.0, 1.0]]))
    _ok(_call(WW.ws_walk_pins, hass, walk_id=wid, p1=[0, 0], q1=[1, 1], p2=[2, 0], q2=[3, 1], z_base=0.0, floor_y=0.0))
    return wid


def test_a_walk_goes_from_the_first_command_to_the_points_in_the_store() -> None:
    hass, cal, bl, coord = _world()
    wid = _walk(hass, bl)
    assert len(bl.sinks) == 1
    prev = _ok(_call(WW.ws_walk_preview, hass, walk_id=wid))
    assert prev["count"] > 5 and prev["flags"]["outside"] == 0 and prev["stats"]["readings"] == 300
    assert all(p["floor_id"] == "ground" and 0.9 <= p["y_m"] <= 1.1 for p in prev["points"])
    assert cal.data["points"] == EXISTING                                      # a preview writes nothing
    saved = _ok(_call(WW.ws_walk_save, hass, walk_id=wid))
    assert saved["walk_id"] == wid and saved["added"] == prev["count"]
    new = cal.data["points"][len(EXISTING):]
    assert len(new) == saved["added"] and all(p["source"] == "ar_walk" and p["walk_id"] == wid and p["device_id"] == "phone" for p in new)
    assert bl.sinks == [] and WW._hub(hass) == {}                              # the walk is closed and the recorder stopped
    coord.heldout_rerun.assert_called_once_with()
    assert _ok(_call(WW.ws_walk_undo, hass, walk_id=wid)) == {"removed": saved["added"]}
    assert cal.data["points"] == EXISTING


def test_the_readings_of_another_beacon_are_not_kept_and_new_addresses_can_be_added() -> None:
    hass, cal, bl, _ = _world()
    wid = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON]))["walk_id"]
    bl.hear("D0:AD:5A:5A:5A:99", 1.0, "rx1", -50.0)
    assert WW._hub(hass)[wid].session.stats()["readings"] == 0
    _ok(_call(WW.ws_walk_addresses, hass, walk_id=wid, addresses=["d0:ad:5a:5a:5a:99"]))
    bl.hear("D0:AD:5A:5A:5A:99", 2.0, "rx1", -50.0)
    assert WW._hub(hass)[wid].session.stats()["readings"] == 1


def test_a_new_walk_closes_the_one_before_it_and_a_cancel_stops_the_recorder() -> None:
    hass, _, bl, _ = _world()
    first = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON]))["walk_id"]
    second = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON]))["walk_id"]
    assert first != second and list(WW._hub(hass)) == [second] and len(bl.sinks) == 1
    assert _ok(_call(WW.ws_walk_cancel, hass, walk_id=second)) == {"ok": True} and bl.sinks == []
    assert _ok(_call(WW.ws_walk_cancel, hass, walk_id=second)) == {"ok": True}          # a walk that is not open is no error


def test_a_command_for_a_walk_that_is_not_open_says_so() -> None:
    hass, _, _, _ = _world()
    for handler, extra in ((WW.ws_walk_poses, {"poses": []}), (WW.ws_walk_preview, {}), (WW.ws_walk_save, {}),
                           (WW.ws_walk_clock, {"exchanges": [[0.0, 1.0, 0.0]]})):
        assert _err(_call(handler, hass, walk_id="ar_nope", **extra)) == "no_walk"


def test_a_preview_or_save_before_the_pins_or_the_clock_is_refused_and_writes_nothing() -> None:
    hass, cal, bl, _ = _world()
    wid = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON]))["walk_id"]
    assert _err(_call(WW.ws_walk_preview, hass, walk_id=wid)) == "no_pins"
    _ok(_call(WW.ws_walk_pins, hass, walk_id=wid, p1=[0, 0], q1=[1, 1], p2=[2, 0], q2=[3, 1], z_base=0.0))
    assert _err(_call(WW.ws_walk_save, hass, walk_id=wid)) == "no_clock"
    assert cal.data["points"] == EXISTING and wid in WW._hub(hass)                      # the walk stays open to be completed


def test_pins_that_disagree_and_a_check_pin_before_the_pins_are_refused() -> None:
    hass, _, _, _ = _world()
    wid = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON]))["walk_id"]
    assert _err(_call(WW.ws_walk_check_pin, hass, walk_id=wid, p=[1, 0], q=[2, 1])) == "no_pins"
    assert _err(_call(WW.ws_walk_pins, hass, walk_id=wid, p1=[0, 0], q1=[1, 1], p2=[3, 0], q2=[5, 1], z_base=0.0)) == "pins_disagree"
    _ok(_call(WW.ws_walk_pins, hass, walk_id=wid, p1=[0, 0], q1=[1, 1], p2=[2, 0], q2=[3, 1], z_base=0.0))
    assert _ok(_call(WW.ws_walk_check_pin, hass, walk_id=wid, p=[1.0, 0.0], q=[2.2, 1.0]))["drift_m"] == 0.2


def test_the_clock_offset_is_the_servers_less_the_phones() -> None:
    hass, _, _, _ = _world()
    wid = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON]))["walk_id"]
    out = _ok(_call(WW.ws_walk_clock, hass, walk_id=wid, exchanges=[[0.0, 100.5, 1.0], [2.0, 102.01, 2.02]]))
    assert abs(out["offset_s"] - 100.0) < 1e-9                                          # the smaller round trip, 0.02 s, decides
    assert isinstance(_ok(_call(WW.ws_walk_ping, hass))["server_time"], float)


def test_with_no_bluetooth_recorder_a_walk_cannot_start() -> None:
    hass, _, _, _ = _world(live=False)
    assert _err(_call(WW.ws_walk_start, hass, addresses=[BEACON])) == "no_live"


def test_a_point_outside_every_room_is_dropped_and_counted() -> None:
    hass, cal, bl, _ = _world()
    wid = _ok(_call(WW.ws_walk_start, hass, addresses=[BEACON]))["walk_id"]
    for i in range(100):
        for src, base in (("rx1", -60.0), ("rx2", -70.0)):
            bl.hear(BEACON, 100.0 + 0.1 * i + 0.05, src, base)
    _ok(_call(WW.ws_walk_poses, hass, walk_id=wid, poses=[{"t": 0.1 * i, "ax": 0.05 * i, "ay": 1.4, "az": 0.0} for i in range(101)]))
    _ok(_call(WW.ws_walk_clock, hass, walk_id=wid, exchanges=[[0.0, 100.0, 0.0]]))
    _ok(_call(WW.ws_walk_pins, hass, walk_id=wid, p1=[0, 0], q1=[20, 20], p2=[2, 0], q2=[22, 20], z_base=0.0))
    prev = _ok(_call(WW.ws_walk_preview, hass, walk_id=wid))
    assert prev["count"] == 0 and prev["flags"]["outside"] > 0
    assert _err(_call(WW.ws_walk_save, hass, walk_id=wid)) == "walk_failed" and cal.data["points"] == EXISTING


def test_the_floor_of_a_place_is_the_rooms_floor_and_the_height_is_counted_from_its_base() -> None:
    hass, cal, _, _ = _world()
    fn = WW.floor_fn_for(cal)
    assert fn(1.0, 1.0, 1.4) == ("ground", "ground", 0.0)
    assert fn(1.0, 1.0, 4.2) == ("up", "up", 2.8)
    assert fn(20.0, 20.0, 1.4) == ("", "ground", 0.0)
    bare = _store(EXISTING)
    assert WW.floor_fn_for(bare)(1.0, 1.0, 1.4) == ("", "", 0.0)                       # no house model: nothing is placed


def test_a_scan_record_is_saved_as_a_file_and_the_oldest_files_go(tmp_path) -> None:
    import json

    async def run_job(fn, *args):
        return fn(*args)

    hass = SimpleNamespace(data={DOMAIN: {DATA_SETTINGS: SimpleNamespace(data={**DEFAULT_SETTINGS})}},
                           config=SimpleNamespace(path=lambda *a: str(tmp_path.joinpath(*a))), async_add_executor_job=run_job)
    record = {"start": [0.0, 1.4, 0.0], "planes": [{"len": 3.0}], "fit": {"x": 3.1, "y": 1.4, "turn": 0.7}}
    name = _ok(_call(WW.ws_walk_scan_log, hass, record=record))["saved"]
    saved = json.loads((tmp_path / WW.SCAN_DIR / name).read_text(encoding="utf-8"))
    assert saved["fit"]["turn"] == 0.7 and saved["start"] == [0.0, 1.4, 0.0]
    for _ in range(WW.SCAN_KEEP + 5):
        _ok(_call(WW.ws_walk_scan_log, hass, record=record))
    assert len(list((tmp_path / WW.SCAN_DIR).glob("*.json"))) == WW.SCAN_KEEP
    big = {"samples": "x" * (WW.SCAN_MAX_BYTES + 1)}
    assert _err(_call(WW.ws_walk_scan_log, hass, record=big)) == "too_large"
