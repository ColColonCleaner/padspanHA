# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""One walking calibration, in memory (T0389 A302 to A304).

A session holds what a walk gives: the readings that the receivers delivered for the walking beacon (each with its time),
the poses of the phone's camera, the clock offset between the phone and the server, and the pins that tie the camera's
frame to the house's. `preview` turns them into the points that a save would store, and into the checks that the dry run
shows. The arithmetic is walk_track.py's. This class reads no Home Assistant object, no store and no clock, so a walk can
be replayed in a test. The recorder (bluetooth_live.py) feeds it the readings, and the commands (ws_walk.py) feed it the
poses and the pins.
"""

from __future__ import annotations

from typing import Any, Callable

from . import walk_track as WT

MAX_READINGS = 400_000      # 30 minutes of 27 receivers at 10Hz is 486,000: the walk stops taking readings past this
MAX_POSES = 120_000         # 30 minutes of poses at 60Hz is 108,000
FloorFn = Callable[[float, float, float], "tuple[str, str, float]"]


class WalkSession:
    def __init__(self, session_id: str, addresses: frozenset[str], max_readings: int = MAX_READINGS,
                 max_poses: int = MAX_POSES) -> None:
        self.id = session_id
        self.addresses = frozenset(str(a).upper() for a in addresses)
        self.max_readings, self.max_poses = int(max_readings), int(max_poses)
        self.readings: list[tuple[float, str, float]] = []
        self.poses: list[WT.Pose] = []
        self.offset: float | None = None
        self.alignment: WT.Alignment | None = None
        self.check_pins: list[tuple[tuple[float, float], tuple[float, float]]] = []
        self.full = False

    # ── what the walk gives ──
    def add_reading(self, t: float, source: str, rssi: float) -> bool:
        if len(self.readings) >= self.max_readings:
            self.full = True
            return False
        self.readings.append((float(t), str(source), float(rssi)))
        return True

    def add_address_reading(self, address: str, t: float, source: str, rssi: float) -> bool:
        """A reading of any address: kept only when the address is one of the walking beacon's."""
        if str(address).upper() not in self.addresses:
            return False
        return self.add_reading(t, source, rssi)

    def add_poses(self, poses: list[dict[str, Any]]) -> int:
        """The camera's poses, phone clock: {t, ax, ay, az, ok}. How many were kept."""
        kept = 0
        for p in poses or ():
            if len(self.poses) >= self.max_poses:
                self.full = True
                break
            try:
                self.poses.append(WT.Pose(float(p["t"]), float(p["ax"]), float(p["ay"]), float(p["az"]), bool(p.get("ok", True))))
            except (KeyError, TypeError, ValueError):
                continue
            kept += 1
        return kept

    def set_clock(self, exchanges: list[tuple[float, float, float]]) -> float:
        self.offset = WT.clock_offset(exchanges)
        return self.offset

    def set_pins(self, p1: tuple[float, float], q1: tuple[float, float], p2: tuple[float, float], q2: tuple[float, float],
                 z_base: float, floor_y: float = 0.0) -> WT.Alignment:
        self.alignment = WT.align_from_pins(p1, q1, p2, q2, z_base, floor_y)
        return self.alignment

    def add_check_pin(self, p: tuple[float, float], q: tuple[float, float]) -> float:
        """A later pin at a known spot: the drift there, in metres. The alignment itself stays as the first two pins made it."""
        if self.alignment is None:
            raise WT.WalkError("no_pins", "the start pins come first")
        self.check_pins.append((p, q))
        return WT.pin_error_m(self.alignment, p, q)

    def stats(self) -> dict[str, Any]:
        return {"readings": len(self.readings), "poses": len(self.poses), "full": self.full,
                "clock": self.offset is not None, "aligned": self.alignment is not None}

    # ── what a save would store ──
    def preview(self, floor_fn: FloorFn, latency_s: float = 0.0) -> dict[str, Any]:
        """The points of the walk and the checks. floor_fn(x, y, z) gives (the floor that the rooms drawn there say, the floor
        that the height says, the base of the floor to use): the match's own rule, passed in. A cell outside every room is
        dropped and counted. A cell where the rooms and the height name two floors is kept on the rooms' floor and counted."""
        if self.alignment is None:
            raise WT.WalkError("no_pins", "no start pins")
        if self.offset is None:
            raise WT.WalkError("no_clock", "no clock exchange")
        path = WT.path_from_poses(self.poses, self.alignment, self.offset)
        cells = WT.bin_readings(path, self.readings, latency_s)
        raw = WT.cells_to_points(cells)
        points: list[dict[str, Any]] = []
        outside = mismatch = 0
        for p in raw:
            by_rooms, by_height, base = floor_fn(p["x_m"], p["y_m"], p["z_m"])
            if not by_rooms:
                outside += 1
                continue
            if by_height and by_rooms != by_height:
                mismatch += 1
            points.append({**p, "floor_id": by_rooms, "device_height_m": round(p["z_m"] - float(base), 3)})
        return {
            "points": points,
            "drift_m": [round(WT.pin_error_m(self.alignment, a, b), 3) for a, b in self.check_pins],
            "flags": {"outside": outside, "floor_mismatch": mismatch},
            "stats": {**self.stats(), "cells": len(cells), "points": len(points)},
        }
