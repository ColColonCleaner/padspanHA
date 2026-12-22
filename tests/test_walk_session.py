# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""One walking calibration in memory: its poses, its readings, its alignment and its preview (walk_session.py, T0389).

The session holds no Home Assistant object. The recorder gives it each reading of the walking beacon, the page gives it
the camera's poses and its pins, and `preview` turns them into the points that a Save would store, with the checks that
the dry run shows: the drift at each pin, the places outside the house, and the stretches where the floor that the height
gives differs from the floor that the rooms give.
"""

from __future__ import annotations

import pytest

from custom_components.padspan_ha.walk_session import WalkSession
from custom_components.padspan_ha.walk_track import WalkError


def _floor_of(x: float, y: float, z: float) -> tuple[str, float, str]:
    """A stand-in for the match's rule: (floor by the rooms, floor by the height, base of the first). Two floors, 2.6m apart;
    the rooms cover x 0 to 10 and y 0 to 10 of both."""
    by_height = "up" if z >= 2.6 - 1e-9 else "down"
    by_rooms = by_height if 0.0 <= x <= 10.0 and 0.0 <= y <= 10.0 else ""
    return by_rooms, by_height, 2.6 if by_height == "up" else 0.0


def _session(**kw) -> WalkSession:
    s = WalkSession("w1", frozenset({"5A:5A:5A:00:00:01"}), **kw)
    s.set_clock([(100.0, 100.0, 100.0)])                                  # the phone's clock is the server's
    s.set_pins((0.0, 0.0), (1.0, 1.0), (2.0, 0.0), (3.0, 1.0), z_base=0.0, floor_y=0.0)
    return s


def _walk(s: WalkSession, speed: float = 0.5, seconds: float = 12.0, rate: float = 20.0, start: float = 100.0,
          rise: float = 0.0) -> None:
    """The camera walks along its x axis, 1.3m up, while two receivers report the beacon at 10Hz."""
    n = int(seconds * rate)
    s.add_poses([{"t": start + i / rate, "ax": speed * i / rate, "ay": 1.3 + rise * i / rate, "az": 0.0, "ok": True} for i in range(n + 1)])
    for i in range(int(seconds * 10)):
        t = start + i / 10.0
        s.add_reading(t, "rx1", -60.0 - i % 3)
        s.add_reading(t + 0.01, "rx2", -70.0 - i % 2)


def test_a_walk_becomes_points_with_their_floor_and_height() -> None:
    s = _session()
    _walk(s)
    out = s.preview(_floor_of)
    assert out["points"], out
    for p in out["points"]:
        assert p["floor_id"] == "down" and abs(p["device_height_m"] - 1.3) < 1e-6, p
        assert {r["source"] for r in p["readings"]} == {"rx1", "rx2"}
    assert out["stats"]["readings"] == 240 and out["stats"]["poses"] == 241


def test_only_readings_of_the_walking_beacons_addresses_are_kept() -> None:
    s = _session()
    assert s.add_address_reading("5A:5A:5A:00:00:01", 100.0, "rx1", -60.0) is True
    assert s.add_address_reading("5A:5A:5A:00:00:99", 100.0, "rx1", -60.0) is False
    assert s.stats()["readings"] == 1


def test_a_stairwell_walk_changes_floor_by_height_and_each_point_keeps_its_own_floor() -> None:
    s = _session()
    _walk(s, speed=0.2, seconds=20.0, rise=0.2)                               # 4m up, 4m along: from 1.3 to 5.3
    out = s.preview(_floor_of)
    floors = {p["floor_id"] for p in out["points"]}
    assert floors == {"down", "up"}, floors
    up = [p for p in out["points"] if p["floor_id"] == "up"]
    assert all(abs(p["device_height_m"] - (p["z_m"] - 2.6)) < 1e-6 for p in up)


def test_a_place_outside_the_house_is_flagged_and_dropped() -> None:
    s = _session()
    _walk(s, speed=1.0, seconds=14.0)                                          # to x = 14: 4m beyond the rooms
    out = s.preview(_floor_of)
    assert out["flags"]["outside"] > 0
    assert all(0.0 <= p["x_m"] <= 10.0 + 0.25 for p in out["points"])


def test_a_floor_by_height_that_the_rooms_do_not_confirm_is_flagged() -> None:
    def odd(x, y, z):
        return "down", "up", 2.6                                               # the rooms say down while the height says up
    s = _session()
    _walk(s, seconds=6.0)
    out = s.preview(odd)
    assert out["flags"]["floor_mismatch"] > 0


def test_a_later_pin_reports_the_drift_at_its_spot() -> None:
    s = _session()
    where = s.alignment.to_house(6.0, 1.3, 0.0)
    s.add_check_pin((6.0, 0.0), (where[0] + 0.3, where[1] + 0.4))
    assert s.preview(_floor_of)["drift_m"] == [pytest.approx(0.5)]


def test_a_walk_with_no_pins_or_no_clock_has_no_preview() -> None:
    s = WalkSession("w2", frozenset({"5A:5A:5A:00:00:02"}))
    with pytest.raises(WalkError) as e:
        s.preview(_floor_of)
    assert e.value.code == "no_pins"
    s.set_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=0.0)
    with pytest.raises(WalkError) as e:
        s.preview(_floor_of)
    assert e.value.code == "no_clock"


def test_the_buffers_are_capped() -> None:
    s = _session(max_readings=50, max_poses=30)
    for i in range(80):
        s.add_reading(100.0 + i / 10.0, "rx1", -60.0)
    s.add_poses([{"t": 100.0 + i / 10.0, "ax": 0.0, "ay": 1.3, "az": 0.0, "ok": True} for i in range(60)])
    st = s.stats()
    assert st["readings"] == 50 and st["poses"] == 30 and st["full"] is True


def test_the_clock_offset_shifts_the_poses_onto_the_servers_clock() -> None:
    s = WalkSession("w3", frozenset({"5A:5A:5A:00:00:03"}))
    s.set_clock([(10.0, 15.0, 10.0)])                                         # the server is 5s ahead
    s.set_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=0.0)
    _walk(s, start=10.0, seconds=8.0)
    for i in range(80):
        s.add_reading(15.0 + i / 10.0, "rx1", -60.0)
        s.add_reading(15.0 + i / 10.0 + 0.01, "rx2", -70.0)
    assert s.preview(_floor_of)["points"]
