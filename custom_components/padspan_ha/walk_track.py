# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""The arithmetic of a walking calibration (T0389 A302 to A304).

A person walks the house with a phone whose camera tracks its own position (WebXR `immersive-ar`, ARCore underneath),
carrying a beacon that the receivers hear. Two things are joined by time: the camera's path, and the readings that each
receiver delivered for the beacon. The result is one calibration point for each 0.5m cell that the walk crossed, at the
place where the person really was, and at the height of the transmitter.

Frames. The camera's frame is WebXR's: x to the right, y up, z towards the person. The house's metres are PadSpan's: x
to the right, y down the page, and z up. The plan is the view from above, so the camera's (x, z) is the plan's (x, y)
with a turn and a shift and no mirror: walking forward (z falls) with no turn moves the person up the page (y falls).
Two pins tie the frames: the person stands at a spot and taps it on the plan, walks a few metres, and taps again. The
scale is 1, because the camera works in metres. A height needs the floor: the phone stands on its bottom edge on the
floor for a moment, and the camera's height at rest, less its distance from the bottom edge, is where the floor is.

Nothing here reads Home Assistant, a store or the clock: every input is an argument, so a walk can be replayed.
"""

from __future__ import annotations

import math
import statistics
from dataclasses import dataclass
from typing import Any, NamedTuple

CELL_M = 0.5            # one spot, as radio_model.CELL_M
MIN_SAMPLES = 3         # a receiver's readings below this leave a point, as calibration_store.MIN_SCANNER_SAMPLES
MIN_RECEIVERS = 2       # a point needs a vector, and live tracking never asks the match with fewer
MAX_SPEED_MS = 2.0      # faster than this is the camera jumping, not a person walking
MAX_GAP_S = 0.5         # two poses further apart than this say nothing about the time between them
MIN_PIN_SPAN_M = 1.0    # two pins closer than this give no direction
PIN_SPAN_TOLERANCE = 0.15   # the camera's walk between the pins and the plan's distance between them may differ by this share
MIN_REST_SAMPLES = 5    # a stand on the floor needs this many frames


class WalkError(ValueError):
    """A walk that cannot be used. `code` is a short word that the panel turns into a sentence."""

    def __init__(self, code: str, message: str = "") -> None:
        super().__init__(message or code)
        self.code = code


class Pose(NamedTuple):
    """One frame of the camera, in its own frame and on the phone's clock (seconds)."""
    t: float
    ax: float
    ay: float
    az: float
    ok: bool        # the camera tracks: False once it lost where it is


class PathPoint(NamedTuple):
    """One frame in the house's metres and on the server's clock."""
    t: float
    x: float
    y: float
    z: float
    ok: bool


@dataclass(frozen=True)
class Alignment:
    """The camera's frame in the house's: plan = turn(camera x, z - the first pin) + the plan's first pin."""
    cos: float
    sin: float
    p0x: float
    p0z: float
    q0x: float
    q0y: float
    z_base: float       # the house elevation of the floor that the phone stood on (the first pin's floor)
    floor_y: float = 0.0    # the camera frame's height of that floor

    def to_house(self, ax: float, ay: float, az: float) -> tuple[float, float, float]:
        dx, dz = ax - self.p0x, az - self.p0z
        return (self.q0x + self.cos * dx - self.sin * dz,
                self.q0y + self.sin * dx + self.cos * dz,
                self.z_base + (ay - self.floor_y))


def align_from_pins(p1: tuple[float, float], q1: tuple[float, float], p2: tuple[float, float], q2: tuple[float, float],
                    z_base: float, floor_y: float = 0.0) -> Alignment:
    """The alignment from two pins: p are the camera's (x, z) at each pin, q the plan's (x, y). The turn is the angle of
    q2 - q1 less the angle of p2 - p1. The pins must lie 1m apart or more, and the camera's distance between them must
    match the plan's within 15%, or one of the taps was off (the camera's metres are true metres)."""
    dpx, dpz = p2[0] - p1[0], p2[1] - p1[1]
    dqx, dqy = q2[0] - q1[0], q2[1] - q1[1]
    lp, lq = math.hypot(dpx, dpz), math.hypot(dqx, dqy)
    if lp < MIN_PIN_SPAN_M or lq < MIN_PIN_SPAN_M:
        raise WalkError("pins_too_close", f"the pins are {min(lp, lq):.2f}m apart, under {MIN_PIN_SPAN_M}m")
    if abs(lp - lq) > PIN_SPAN_TOLERANCE * max(lp, lq):
        raise WalkError("pins_disagree", f"the camera walked {lp:.2f}m between the pins, the plan says {lq:.2f}m")
    turn = math.atan2(dqy, dqx) - math.atan2(dpz, dpx)
    return Alignment(cos=math.cos(turn), sin=math.sin(turn), p0x=p1[0], p0z=p1[1], q0x=q1[0], q0y=q1[1],
                     z_base=float(z_base), floor_y=float(floor_y))


def pin_error_m(al: Alignment, p: tuple[float, float], q: tuple[float, float]) -> float:
    """How far the camera puts the person from the spot that a later pin names, on the plan: the drift there."""
    x, y, _z = al.to_house(p[0], 0.0, p[1])
    return math.hypot(x - q[0], y - q[1])


def floor_y_from_rest(ay_samples: list[float], camera_offset_m: float) -> float:
    """Where the floor is in the camera's frame: the phone stood on its bottom edge, camera facing forward, so the camera
    was `camera_offset_m` above the floor. The median of the stand, so one frame that jumps changes nothing."""
    vals = [float(v) for v in ay_samples if v is not None and math.isfinite(float(v))]
    if len(vals) < MIN_REST_SAMPLES:
        raise WalkError("rest_too_short", f"{len(vals)} frames of rest, at least {MIN_REST_SAMPLES} needed")
    return statistics.median(vals) - float(camera_offset_m)


def height_drift_m(al: Alignment, ay_samples: list[float], camera_offset_m: float, floor_z: float) -> float:
    """The camera's drift in height after a stand on a floor of known elevation: the elevation that the alignment gives
    that floor, less the floor's true elevation. Positive means the camera reads too high."""
    measured = al.z_base + (floor_y_from_rest(ay_samples, camera_offset_m) - al.floor_y)
    return measured - float(floor_z)


def clock_offset(exchanges: list[tuple[float, float, float]]) -> float:
    """The server's clock less the phone's, from exchanges (phone time at send, server time, phone time at receive). The
    exchange with the smallest round trip is the one whose delay is least in doubt: offset = server - (send + receive) / 2."""
    if not exchanges:
        raise WalkError("no_clock", "no exchange with the server")
    send, server, receive = min(exchanges, key=lambda e: e[2] - e[0])
    return float(server) - (float(send) + float(receive)) / 2.0


def path_from_poses(poses: list[Pose], al: Alignment, offset: float) -> list[PathPoint]:
    """The poses in the house's metres and on the server's clock, in time order."""
    out = [PathPoint(p.t + offset, *al.to_house(p.ax, p.ay, p.az), bool(p.ok)) for p in poses]
    out.sort(key=lambda p: p.t)
    return out


def position_at(path: list[PathPoint], t: float, max_gap_s: float = MAX_GAP_S,
                max_speed: float = MAX_SPEED_MS) -> tuple[float, float, float] | None:
    """Where the person was at time t, by a straight line between the two poses around it. None outside the path, where
    either pose lost tracking, where the poses lie further apart than max_gap_s, or where the walk between them is
    faster than max_speed."""
    if len(path) < 2 or t < path[0].t or t > path[-1].t:
        return None
    lo, hi = 0, len(path) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if path[mid].t <= t:
            lo = mid
        else:
            hi = mid
    a, b = path[lo], path[hi]
    # A reading heard at the very moment of a pose has that pose's place, whatever lies beyond it.
    if t == a.t:
        return (a.x, a.y, a.z) if a.ok else None
    if t == b.t:
        return (b.x, b.y, b.z) if b.ok else None
    if not (a.ok and b.ok):
        return None
    span = b.t - a.t
    if span <= 0 or span > max_gap_s:
        return None
    if math.dist((a.x, a.y, a.z), (b.x, b.y, b.z)) / span > max_speed:
        return None
    k = (t - a.t) / span
    return (a.x + k * (b.x - a.x), a.y + k * (b.y - a.y), a.z + k * (b.z - a.z))


class Cell:
    """The readings heard in one 0.5m cell: the places of the readings, and the readings of each receiver."""
    __slots__ = ("sum_x", "sum_y", "sum_z", "n", "by_source")

    def __init__(self) -> None:
        self.sum_x = self.sum_y = self.sum_z = 0.0
        self.n = 0
        self.by_source: dict[str, list[float]] = {}


def bin_readings(path: list[PathPoint], readings: list[tuple[float, str, float]], latency_s: float = 0.0,
                 cell_m: float = CELL_M) -> dict[tuple[int, int, int], Cell]:
    """Each reading (server time, receiver, rssi) in the cell of the place where it was SENT: its time less latency_s, the
    delay of the receiver's reading against the phone's clock. A reading with no position (outside the path, no tracking,
    a jump) is dropped. The cell is the place in x, y and height, each in steps of cell_m."""
    cells: dict[tuple[int, int, int], Cell] = {}
    for t, src, rssi in readings:
        pos = position_at(path, float(t) - latency_s)
        if pos is None:
            continue
        key = (round(pos[0] / cell_m), round(pos[1] / cell_m), round(pos[2] / cell_m))
        c = cells.get(key)
        if c is None:
            c = cells[key] = Cell()
        c.sum_x += pos[0]
        c.sum_y += pos[1]
        c.sum_z += pos[2]
        c.n += 1
        c.by_source.setdefault(str(src), []).append(float(rssi))
    return cells


def cells_to_points(cells: dict[tuple[int, int, int], Cell], min_samples: int = MIN_SAMPLES,
                    min_receivers: int = MIN_RECEIVERS) -> list[dict[str, Any]]:
    """One point for each cell with enough readings: a receiver that has fewer than min_samples in it leaves, and the
    cell is a point only if min_receivers remain. The place is the mean of the places of its readings, a reading is the
    median of its samples, and `z_m` is the elevation of the transmitter, from which the floor and the height above it
    follow (calibration_store.place_floor)."""
    out: list[dict[str, Any]] = []
    for c in cells.values():
        readings = []
        for src, vals in sorted(c.by_source.items()):
            if len(vals) < min_samples:
                continue
            readings.append({"source": src, "mean_rssi": round(statistics.median(vals), 1),
                             "std_rssi": round(statistics.pstdev(vals), 2), "sample_count": len(vals),
                             "rssi_samples": [round(v, 1) for v in vals]})
        if len(readings) < min_receivers:
            continue
        out.append({"x_m": round(c.sum_x / c.n, 3), "y_m": round(c.sum_y / c.n, 3), "z_m": round(c.sum_z / c.n, 3),
                    "readings": readings, "n_samples": c.n})
    out.sort(key=lambda p: (p["z_m"], p["y_m"], p["x_m"]))
    return out
