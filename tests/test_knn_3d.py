# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The fingerprint match in one 3D space (Projects T0389 A199).

knn_locate takes its k nearest points from the whole house, with no floor vote, and gives their weighted mean x, y
and height. A point's height is its floor's base plus its device_height_m, or the assumed device height. The place's
floor is the mapped floor whose base is the highest at or below that height, and z_m is the height above it. A point
on a floor with no map takes no part."""

from __future__ import annotations

import math

from custom_components.padspan_ha.calibration_store import CalibrationStore, knn_weight

QUERY = {"s1": -60.0, "s2": -70.0, "s3": -80.0, "s4": -65.0}


def _point(pid: str, x: float, y: float, floor: str, deltas: tuple[float, ...], h: float | None = None) -> dict:
    p = {"id": pid, "x_m": x, "y_m": y, "floor_id": floor, "room": "Hall", "label": "",
         "scanner_readings": [{"source": s, "mean_rssi": QUERY[s] + d} for s, d in zip(QUERY, deltas)]}
    if h is not None:
        p["device_height_m"] = h
    return p


class _Fabric:
    def __init__(self, floors):
        self._floors = floors

    def floors_status(self):
        return {f: {"rooms": 2} for f in self._floors}


class _Model:
    def __init__(self, bases, mapped):
        self._bases = bases
        self.fabric = _Fabric(mapped)

    def floor_base_elevations_m(self):
        return dict(self._bases)


class _Store:
    """Enough of a CalibrationStore for knn_locate, with a house of two mapped floors."""

    def __init__(self, pts, model=None):
        self.data = {"points": pts}
        self._model = model

    _readings_to_map = staticmethod(CalibrationStore._readings_to_map)

    def excluded_sources(self):
        return frozenset()

    def match_points(self):
        return self.data["points"]


HOUSE = _Model({"downstairs": 0.0, "upstairs": 2.63, "garage": 2.63}, ["downstairs", "upstairs"])
BEST = (1.0, -1.0, 1.0, -1.0)            # 1 dB RMS from the query
NEXT = (2.0, -2.0, 1.5, -1.5)            # 1.77 dB RMS


def test_a_pin_upstairs_is_found_upstairs_at_its_height() -> None:
    pts = [_point("up", 2.0, 3.0, "upstairs", BEST, 0.8),
           _point("down1", 2.0, 3.0, "downstairs", NEXT, 1.0),
           _point("down2", 4.0, 3.0, "downstairs", tuple(-d for d in NEXT), 1.0)]
    got = CalibrationStore.knn_locate(_Store(pts, HOUSE), dict(QUERY))
    assert got is not None and got["floor_id"] == "upstairs", got
    # The two weaker neighbours downstairs still pull the height a little (about 2% of the weight).
    assert abs(got["z_m"] - 0.8) < 0.15 and math.hypot(got["x_m"] - 2.0, got["y_m"] - 3.0) < 0.1, got


def test_the_neighbours_come_from_both_floors_with_no_floor_vote() -> None:
    """Three equal matches, one upstairs and two downstairs: x, y and height are their plain mean. A floor vote would
    have dropped the upstairs point from x and y."""
    pts = [_point("a", 0.0, 0.0, "downstairs", NEXT, 1.0), _point("b", 3.0, 0.0, "downstairs", NEXT, 1.0),
           _point("c", 0.0, 3.0, "upstairs", NEXT, 1.0)]
    got = CalibrationStore.knn_locate(_Store(pts, HOUSE), dict(QUERY))
    assert got is not None
    assert abs(got["x_m"] - 1.0) < 2e-3 and abs(got["y_m"] - 1.0) < 2e-3, got
    # Absolute heights 1.0, 1.0 and 3.63: their mean 1.877 is below the upstairs base, so downstairs at 1.877.
    assert got["floor_id"] == "downstairs" and abs(got["z_m"] - (1.0 + 1.0 + 3.63) / 3) < 2e-3, got


def test_a_point_on_a_floor_with_no_map_takes_no_part() -> None:
    pts = [_point("g", 9.0, 9.0, "garage", BEST, 1.0),
           _point("a", 0.0, 0.0, "downstairs", NEXT, 1.0), _point("b", 2.0, 0.0, "downstairs", NEXT, 1.0),
           _point("c", 1.0, 2.0, "downstairs", NEXT, 1.0)]
    got = CalibrationStore.knn_locate(_Store(pts, HOUSE), dict(QUERY))
    assert got is not None and got["floor_id"] == "downstairs" and got["x_m"] < 3.0, got


def test_any_number_of_floors_each_at_its_own_base() -> None:
    """Four mapped storeys and a mezzanine that shares a base with the second: the place lands on the storey whose
    base is the highest at or below its height, and on the floor with the most weight among floors at that base."""
    house = _Model({"basement": -2.5, "ground": 0.0, "mezzanine": 0.0, "first": 2.8, "second": 5.6},
                   ["basement", "ground", "mezzanine", "first", "second"])
    for floor, base in (("basement", -2.5), ("ground", 0.0), ("first", 2.8), ("second", 5.6)):
        pts = [_point("p", 1.0, 1.0, floor, BEST, 1.2), _point("q", 9.0, 9.0, "mezzanine", NEXT, 1.0),
               _point("r", 9.0, 1.0, "ground", tuple(-d for d in NEXT), 1.0)]
        got = CalibrationStore.knn_locate(_Store(pts, house), dict(QUERY))
        assert got is not None and got["floor_id"] == floor, (floor, got)
        assert abs(got["z_m"] - 1.2) < 0.15, (floor, got)   # the weaker neighbours pull a little


def test_with_no_model_every_floor_is_at_zero_and_the_heaviest_floor_holds_the_place() -> None:
    pts = [_point("up", 2.0, 3.0, "upstairs", BEST, 0.8), _point("d", 2.0, 3.0, "downstairs", NEXT, 1.0),
           _point("e", 4.0, 3.0, "downstairs", NEXT, 1.0)]
    got = CalibrationStore.knn_locate(_Store(pts), dict(QUERY))
    w_up = knn_weight(1.0)
    w_down = 2 * knn_weight(3.125)
    assert got is not None and got["floor_id"] == ("upstairs" if w_up > w_down else "downstairs"), got
    assert got["z_m"] is not None
