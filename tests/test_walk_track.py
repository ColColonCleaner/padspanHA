# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The arithmetic of a walking calibration (walk_track.py, T0389 A302 to A304).

A phone's camera gives its position in the camera's own frame (WebXR `local-floor`: x to the right, y up, z towards the
person). Two pins on the plan tie that frame to the house's metres (x to the right, y down, z up). The readings that the
receivers delivered for a beacon, each with its time, are then placed on the path and cut into 0.5m cells.
"""

from __future__ import annotations

import math

import pytest

from custom_components.padspan_ha.walk_track import (
    Alignment, Pose, WalkError, align_from_pins, bin_readings, cells_to_points, clock_offset, floor_y_from_rest,
    height_drift_m, path_from_poses, pin_error_m, position_at,
)


def _turn(x: float, y: float, deg: float, dx: float = 0.0, dy: float = 0.0) -> tuple[float, float]:
    """A plan point turned by deg about the origin, then shifted: how a test builds a known alignment."""
    a = math.radians(deg)
    return x * math.cos(a) - y * math.sin(a) + dx, x * math.sin(a) + y * math.cos(a) + dy


def _pins(deg: float = 30.0, shift: tuple[float, float] = (4.0, 7.0)):
    """Pin 1 at the camera's (1, 2) and pin 2 at (3, 1): the plan's points follow from a known turn and shift."""
    p1, p2 = (1.0, 2.0), (3.0, 1.0)
    q1 = _turn(p1[0] - p1[0], p1[1] - p1[1], deg, *shift)
    q2 = _turn(p2[0] - p1[0], p2[1] - p1[1], deg, *shift)
    return p1, q1, p2, q2


def test_two_pins_give_the_turn_and_the_shift() -> None:
    p1, q1, p2, q2 = _pins()
    al = align_from_pins(p1, q1, p2, q2, z_base=0.0)
    # A third camera point goes where the same turn and shift put it.
    want = _turn(5.0 - p1[0], 6.0 - p1[1], 30.0, 4.0, 7.0)
    x, y, z = al.to_house(5.0, 1.4, 6.0)
    assert (round(x, 6), round(y, 6)) == (round(want[0], 6), round(want[1], 6))
    assert z == pytest.approx(1.4)


def test_the_plan_is_the_view_from_above_with_no_mirror() -> None:
    # The plan's y points down the page and the camera's z points back, so walking forward (z falls) with no turn moves
    # the person up the page (y falls). A mirror in the alignment would flip that.
    al = align_from_pins((0.0, 0.0), (10.0, 10.0), (0.0, -2.0), (10.0, 8.0), z_base=0.0)
    assert al.to_house(0.0, 1.0, -3.0)[:2] == pytest.approx((10.0, 7.0))
    # A step to the camera's right (x rises) moves the person right on the plan.
    assert al.to_house(1.0, 1.0, 0.0)[:2] == pytest.approx((11.0, 10.0))


def test_the_height_is_the_floors_base_plus_the_cameras_rise() -> None:
    al = align_from_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=2.6)
    assert al.to_house(0.0, 1.3, 0.0)[2] == pytest.approx(3.9)
    assert al.to_house(0.0, 3.9, 0.0)[2] == pytest.approx(6.5)     # a stairwell up: one continuous curve


def test_the_floor_is_where_the_phone_stood_on_its_bottom_edge() -> None:
    # The phone stands upright on the floor with its camera facing forward. The camera is `offset` above the floor, so the
    # floor lies `offset` below the camera's height: the median of the stand, not one frame's.
    samples = [0.31, 0.30, 0.29, 0.30, 0.30, 0.31, 0.29, 0.30, 0.30, 0.55]    # one frame jumps
    assert floor_y_from_rest(samples, camera_offset_m=0.10) == pytest.approx(0.20)
    with pytest.raises(WalkError) as e:
        floor_y_from_rest([0.3, 0.3], camera_offset_m=0.10)
    assert e.value.code == "rest_too_short"


def test_the_height_counts_from_the_floor_that_the_phone_stood_on() -> None:
    al = align_from_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=2.6, floor_y=0.20)
    assert al.to_house(0.0, 1.5, 0.0)[2] == pytest.approx(2.6 + 1.3)             # 1.3m above the floor that it stood on
    assert al.to_house(0.0, 0.20, 0.0)[2] == pytest.approx(2.6)


def test_a_rest_on_a_floor_at_the_end_shows_the_drift_in_height() -> None:
    al = align_from_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=0.0, floor_y=0.20)
    # The phone stands on the upstairs floor (elevation 2.6m) and its camera reads 0.10m above the floor by the offset.
    rest = [2.90] * 8                                  # AR height of the camera: the floor is at 2.80 in the AR frame
    assert height_drift_m(al, rest, camera_offset_m=0.10, floor_z=2.6) == pytest.approx(0.0)
    assert height_drift_m(al, [2.95] * 8, camera_offset_m=0.10, floor_z=2.6) == pytest.approx(0.05)


def test_pins_too_close_or_that_disagree_are_refused() -> None:
    with pytest.raises(WalkError) as e:
        align_from_pins((0.0, 0.0), (0.0, 0.0), (0.4, 0.0), (0.4, 0.0), z_base=0.0)
    assert e.value.code == "pins_too_close"
    with pytest.raises(WalkError) as e:
        align_from_pins((0.0, 0.0), (0.0, 0.0), (3.0, 0.0), (5.0, 0.0), z_base=0.0)   # the camera walked 3m, the pins say 5m
    assert e.value.code == "pins_disagree"


def test_a_later_pin_reports_the_drift_at_its_spot() -> None:
    p1, q1, p2, q2 = _pins()
    al = align_from_pins(p1, q1, p2, q2, z_base=0.0)
    p = (6.0, 5.0)
    where = al.to_house(p[0], 1.3, p[1])
    assert pin_error_m(al, p, (where[0], where[1])) == pytest.approx(0.0, abs=1e-9)
    assert pin_error_m(al, p, (where[0] + 0.3, where[1] + 0.4)) == pytest.approx(0.5)


def test_the_clock_offset_comes_from_the_exchange_with_the_smallest_round_trip() -> None:
    # (phone time at send, server time, phone time at receive): the server is 5.0s ahead.
    exchanges = [(100.0, 105.30, 100.60), (130.0, 135.02, 130.04), (160.0, 165.50, 161.00)]
    assert clock_offset(exchanges) == pytest.approx(5.0)
    with pytest.raises(WalkError):
        clock_offset([])


def _straight_path(speed: float = 0.5, seconds: float = 10.0, rate: float = 30.0, rise: float = 0.0):
    """A walk along the plan's x axis from (0, 0), poses at `rate` Hz, the camera 1.3m up, the phone's clock = the server's."""
    al = align_from_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=0.0)
    poses = [Pose(t=i / rate, ax=speed * i / rate, ay=1.3 + rise * i / rate, az=0.0, ok=True)
             for i in range(int(seconds * rate) + 1)]
    return path_from_poses(poses, al, offset=0.0)


def test_a_position_between_two_poses_is_interpolated() -> None:
    path = _straight_path()
    x, y, z = position_at(path, 4.0)
    assert (round(x, 6), round(y, 6), round(z, 6)) == (2.0, 0.0, 1.3)
    assert position_at(path, -1.0) is None and position_at(path, 11.0) is None


def test_no_position_where_the_camera_lost_tracking_or_the_gap_is_long() -> None:
    al = align_from_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=0.0)
    poses = [Pose(0.0, 0.0, 1.3, 0.0, True), Pose(1.0, 0.5, 1.3, 0.0, False), Pose(2.0, 1.0, 1.3, 0.0, True),
             Pose(5.0, 2.5, 1.3, 0.0, True)]
    path = path_from_poses(poses, al, offset=0.0)
    assert position_at(path, 0.5) is None          # the next pose lost tracking
    assert position_at(path, 1.5) is None          # the previous pose lost tracking
    assert position_at(path, 3.0) is None          # a gap of 3s between two poses
    assert position_at(path, 2.0) is not None


def test_no_position_while_the_walk_is_faster_than_a_person_walks() -> None:
    al = align_from_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=0.0)
    poses = [Pose(0.0, 0.0, 1.3, 0.0, True), Pose(0.2, 1.0, 1.3, 0.0, True), Pose(0.4, 1.1, 1.3, 0.0, True)]
    path = path_from_poses(poses, al, offset=0.0)
    assert position_at(path, 0.1) is None           # 5m/s: the camera jumped
    assert position_at(path, 0.3) is not None       # 0.5m/s


def test_the_poses_follow_the_servers_clock() -> None:
    al = align_from_pins((0.0, 0.0), (0.0, 0.0), (2.0, 0.0), (2.0, 0.0), z_base=0.0)
    poses = [Pose(10.0, 0.0, 1.3, 0.0, True), Pose(10.4, 0.2, 1.3, 0.0, True)]
    path = path_from_poses(poses, al, offset=5.0)
    assert position_at(path, 15.2)[0] == pytest.approx(0.1)
    assert position_at(path, 10.2) is None                          # the phone's own time is not the server's


def _readings(source: str, base: float, start: float, stop: float, rate: float = 10.0):
    n = int((stop - start) * rate)
    return [(start + i / rate, source, base - (i % 3)) for i in range(n)]


def test_readings_fall_in_the_cell_of_the_place_where_they_were_heard() -> None:
    path = _straight_path(speed=0.5, seconds=10.0)               # 0 to 5m along x
    readings = _readings("rx1", -60.0, 0.5, 9.5)
    cells = bin_readings(path, readings)
    want = {round(0.5 * t / 0.5) for t, _s, _v in readings}          # x = 0.5 * t, in cells of 0.5m
    assert {k[0] for k in cells} == want
    assert all(k[1] == 0 for k in cells)                            # no sideways step
    assert all(k[2] == 3 for k in cells)                            # the camera's 1.3m is the cell at 1.5m


def test_a_delay_moves_a_reading_back_along_the_path() -> None:
    path = _straight_path(speed=1.0, seconds=6.0)                   # 1m/s: x equals the time
    one = [(3.0, "rx1", -60.0)]
    near = bin_readings(path, one, latency_s=0.0)
    late = bin_readings(path, one, latency_s=1.0)                   # heard at 3.0s, sent at 2.0s: x = 2
    assert list(near) == [(6, 0, 3)] and list(late) == [(4, 0, 3)]


def test_a_cell_is_a_point_only_with_enough_samples_from_enough_receivers() -> None:
    path = _straight_path(speed=0.25, seconds=8.0)                  # 0 to 2m
    readings = _readings("rx1", -60.0, 0.0, 8.0) + _readings("rx2", -70.0, 0.0, 8.0)
    readings += [(1.0, "rx3", -80.0), (1.1, "rx3", -81.0)]          # two samples only: below the store's three
    points = cells_to_points(bin_readings(path, readings))
    assert points, "a slow walk of 8s with two receivers makes points"
    for p in points:
        srcs = {r["source"] for r in p["readings"]}
        assert srcs == {"rx1", "rx2"}, srcs
        for r in p["readings"]:
            assert r["sample_count"] >= 3
    one_receiver = cells_to_points(bin_readings(path, _readings("rx1", -60.0, 0.0, 8.0)))
    assert one_receiver == []                                        # a point needs two receivers


def test_a_points_reading_is_the_median_of_its_samples() -> None:
    path = _straight_path(speed=0.0, seconds=4.0)                    # stands still
    readings = [(0.5 + 0.1 * i, "rx1", v) for i, v in enumerate([-60.0, -62.0, -90.0, -61.0, -63.0])]
    readings += [(0.5 + 0.1 * i, "rx2", -70.0) for i in range(5)]
    (p,) = cells_to_points(bin_readings(path, readings))
    by = {r["source"]: r for r in p["readings"]}
    assert by["rx1"]["mean_rssi"] == -62.0 and by["rx1"]["sample_count"] == 5
    # The store keeps the samples of a reading, and takes its median and spread from them.
    assert sorted(by["rx1"]["rssi_samples"]) == [-90.0, -63.0, -62.0, -61.0, -60.0]
    assert len(by["rx2"]["rssi_samples"]) == by["rx2"]["sample_count"] == 5
    assert by["rx2"]["mean_rssi"] == -70.0 and by["rx2"]["std_rssi"] == 0.0


def test_a_stairwell_makes_cells_at_each_height() -> None:
    path = _straight_path(speed=0.2, seconds=20.0, rise=0.2)         # up 4m while it goes 4m along
    readings = _readings("rx1", -60.0, 0.5, 19.5) + _readings("rx2", -70.0, 0.5, 19.5)
    points = cells_to_points(bin_readings(path, readings))
    zs = sorted(round(p["z_m"], 1) for p in points)
    assert zs[0] < 2.0 and zs[-1] > 4.5
    assert len(points) > 8


def test_a_point_sits_at_the_mean_of_the_places_of_its_samples() -> None:
    path = _straight_path(speed=0.5, seconds=10.0)
    readings = _readings("rx1", -60.0, 0.0, 10.0) + _readings("rx2", -70.0, 0.0, 10.0)
    for p in cells_to_points(bin_readings(path, readings)):
        assert abs(p["x_m"] - round(p["x_m"] / 0.5) * 0.5) <= 0.25 + 1e-9
        assert p["n_samples"] >= 6


def test_the_shared_vectors_give_the_same_numbers_as_the_page() -> None:
    """tests/data/walk_vectors.json is read by tests/js/ar_walk_geometry.mjs too: the page and the server align alike."""
    import json  # noqa: PLC0415
    from pathlib import Path  # noqa: PLC0415
    data = json.loads((Path(__file__).parent / "data" / "walk_vectors.json").read_text(encoding="utf-8"))
    for case in data["alignments"]:
        al = align_from_pins(tuple(case["p1"]), tuple(case["q1"]), tuple(case["p2"]), tuple(case["q2"]),
                             z_base=case["z_base"], floor_y=case["floor_y"])
        for pt in case["points"]:
            got = al.to_house(*pt["ar"])
            assert got == pytest.approx(tuple(pt["house"]), abs=1e-9), (case["name"], pt, got)


def test_the_alignment_is_plain_data() -> None:
    al = align_from_pins((0.0, 0.0), (1.0, 2.0), (2.0, 0.0), (3.0, 2.0), z_base=2.6)
    assert isinstance(al, Alignment)
    assert al == Alignment(**{k: getattr(al, k) for k in al.__dataclass_fields__})
