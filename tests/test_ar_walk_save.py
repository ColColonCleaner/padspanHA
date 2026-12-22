# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The save of an AR walk (T0389): its points go into the calibration store with the walk's id, and only they come out again.

walk_session.WalkSession.preview gives the points: the place where the transmitter was (x_m, y_m), its floor and height above
it, and the readings of each receiver with their samples. CalibrationStore.async_add_ar_walk stores them.
"""

from __future__ import annotations

import asyncio

import pytest

from custom_components.padspan_ha import walk_session as WS
from custom_components.padspan_ha import walk_track as WT
from tests.test_room_walk import EXISTING, _store

OTHER = "D0:AD:5A:5A:5A:13"
BEACON = "D0:AD:5A:5A:5A:12"


def _run(coro):
    return asyncio.run(coro)


def _walk_points() -> list[dict]:
    """A 10 s walk along x at 0.5 m/s, 10 readings a second from three receivers, through the session's own preview."""
    s = WS.WalkSession("w1", frozenset({BEACON}))
    s.add_poses([{"t": 0.1 * i, "ax": 0.05 * i, "ay": 1.4, "az": 0.0} for i in range(101)])
    s.set_clock([(0.0, 0.0, 0.0), (1.0, 1.0, 1.0)])
    s.set_pins((0.0, 0.0), (1.0, 1.0), (2.0, 0.0), (3.0, 1.0), 0.0, 0.0)
    for i in range(100):
        for src, base in (("rx1", -60.0), ("rx2", -70.0), ("rx3", -75.0)):
            s.add_address_reading(BEACON, 0.1 * i + 0.05, src, base - 0.02 * i)
        s.add_address_reading(OTHER, 0.1 * i, "rx1", -40.0)
    out = s.preview(lambda x, y, z: ("ground", "ground", 0.0))
    assert out["points"], out
    return out["points"]


def test_the_points_of_a_walk_are_stored_with_their_place_height_and_samples() -> None:
    s = _store(EXISTING)
    pts = _walk_points()
    res = _run(s.async_add_ar_walk("w1", pts, device_id="phone"))
    assert res == {"walk_id": "w1", "added": len(pts)}
    assert s.data["points"][:len(EXISTING)] == EXISTING                  # the old points as they were
    new = s.data["points"][len(EXISTING):]
    assert all(p["source"] == "ar_walk" and p["walk_id"] == "w1" and p["label"] == "[AR walk] w1" for p in new)
    assert all(p["device_id"] == "phone" and p["floor_id"] == "ground" for p in new)
    assert all(isinstance(p["x_m"], float) and isinstance(p["y_m"], float) for p in new)
    assert all(p["device_height_m"] == pytest.approx(1.4, abs=0.01) for p in new)
    first = new[0]
    assert {r["source"] for r in first["scanner_readings"]} == {"rx1", "rx2", "rx3"}
    assert all(r["sample_count"] >= 3 and len(r["rssi_samples"]) == r["sample_count"] for r in first["scanner_readings"])
    s.store.async_save.assert_awaited()


def test_a_walk_saved_twice_is_stored_once() -> None:
    s = _store(EXISTING)
    pts = _walk_points()
    _run(s.async_add_ar_walk("w1", pts))
    n = len(s.data["points"])
    with pytest.raises(ValueError, match="already saved"):
        _run(s.async_add_ar_walk("w1", pts))
    assert len(s.data["points"]) == n


def test_a_walk_with_no_points_or_no_id_is_refused_and_writes_nothing() -> None:
    s = _store(EXISTING)
    with pytest.raises(ValueError, match="no points"):
        _run(s.async_add_ar_walk("w1", []))
    with pytest.raises(ValueError, match="needs an id"):
        _run(s.async_add_ar_walk("", _walk_points()))
    assert s.data["points"] == EXISTING
    s.store.async_save.assert_not_awaited()


def test_undo_removes_only_that_walks_points() -> None:
    s = _store(EXISTING)
    _run(s.async_add_ar_walk("w1", _walk_points()))
    _run(s.async_add_ar_walk("w2", _walk_points()))
    n_one = sum(1 for p in s.data["points"] if p.get("walk_id") == "w1")
    assert n_one and _run(s.async_remove_ar_walk("w1")) == n_one
    assert not any(p.get("walk_id") == "w1" for p in s.data["points"])
    assert any(p.get("walk_id") == "w2" for p in s.data["points"])
    assert s.data["points"][:len(EXISTING)] == EXISTING
    assert _run(s.async_remove_ar_walk("w1")) == 0                      # a second undo finds nothing


def test_a_room_walk_with_the_same_id_is_not_taken_for_an_ar_walk() -> None:
    s = _store(EXISTING + [{"id": "cp_x", "source": "room_walk", "walk_id": "w1", "x_m": 1.0, "y_m": 1.0, "scanner_readings": []}])
    _run(s.async_add_ar_walk("w1", _walk_points()))                    # not refused: the other walk is a room walk
    assert _run(s.async_remove_ar_walk("w1")) > 0
    assert any(p.get("id") == "cp_x" for p in s.data["points"])         # the room walk's point stays
    assert WT.CELL_M == 0.5
