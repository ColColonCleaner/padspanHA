# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""The pinned beacons teach the radio model (pure: no Home Assistant object, no I/O, no clock).

A pinned beacon's place is declared: an owner's pin, or a receiver's own beacon at its receiver (receiver_beacons.py).
The live solver places it all the same, so the distance between the two, the dotted line on the maps, is the model's
error, measured at every pin all the time. Kind "pins" of the radio model (fabric_judge.KINDS) is the settings' numbers
with one offset and one slope per receiver, chosen so that the pins' mean error is smallest. It is judged by the one test of
the fabric like every other kind, and made again as the pins' readings change, with adaptive learning on only
(fabric_refresh.py). Projects T0389.

A pin's visit (radio_model.visits, "auto") is the median of its newest automatic points, so the offsets follow the
radio as it is now, while the pins themselves stay where they are.

Measured on the owner's house (2026-12-16, 26 pins, 93 test spots, each pin left out of its own tuning): offsets on a
2dB grid, then one pass of slopes, took the test's loss from 0.296 to 0.268 and the rooms right from 56 to 61; offsets
alone gave 0.283, inside the test's margin, and a 1dB grid gave 0.296 (it fitted the pins' noise).
"""

from __future__ import annotations

import math
from typing import Any

GRID_DB = tuple(float(v) for v in range(-12, 13, 2))   # the offsets tried per receiver
ROUNDS = 3                                              # passes over the receivers; fewer when one moves nothing
SLOPES = (1.8, 2.0, 2.2, 2.5, 2.8, 3.1, 3.5)            # the slopes tried per receiver, after the offsets
ERR_CAP_M = 10.0                                        # one pin the solver cannot place counts this much, no more
MIN_PINS = 3                                            # fewer pins than this teach nothing


def pin_visits(visits: list[dict]) -> list[dict]:
    """The visits of pinned beacons: their automatic points, never the robot's."""
    return [v for v in visits if v.get("auto") and not v.get("robot")]


def fits(site: Any, tuned: dict[str, tuple[float, float]]) -> dict[str, tuple[float, float]]:
    """{receiver: (dBm at 1 m, n)} for every placed receiver: the settings' numbers, with its tuned offset and slope."""
    out = {}
    for rx in site.positions:
        off, n = tuned.get(rx, (0.0, site.n_exp))
        out[rx] = (round(site.ref + off, 1), n)
    return out


def errors(site: Any, pins: list[dict], tuned: dict[str, tuple[float, float]]) -> list[float]:
    """Each pin's distance from its solved place, in metres, ERR_CAP_M at most and where it cannot be placed."""
    f = fits(site, tuned)
    out = []
    for v in pins:
        # Kind "pins" reads every sender at the house's strength: no scale (tx_scale.py) in its tuning.
        got = site.place(v["rx"], v["floor_id"], f)[0]
        out.append(ERR_CAP_M if got is None else min(ERR_CAP_M, math.hypot(got[0] - v["x_m"], got[1] - v["y_m"])))
    return out


def tune(site: Any, pins: list[dict]) -> dict[str, tuple[float, float]]:
    """{receiver: (offset in dB, slope)} that makes the pins' mean error smallest: coordinate descent over GRID_DB,
    then one pass over SLOPES. Only receivers that hear a pin move; none moves with fewer than MIN_PINS pins. A receiver
    left at (0, the settings' slope) is left out."""
    if len(pins) < MIN_PINS:
        return {}
    heard = sorted({s for v in pins for s in v["rx"] if s in site.positions})
    now = {rx: (0.0, site.n_exp) for rx in heard}

    def loss() -> float:
        e = errors(site, pins, now)
        return sum(e) / len(e)

    def best_of(rx: str, tries: list[tuple[float, float]], best: float) -> tuple[float, bool]:
        keep, moved = now[rx], False
        for t in tries:
            if t == keep:
                continue
            now[rx] = t
            val = loss()
            if val < best - 1e-6:
                best, keep, moved = val, t, True
        now[rx] = keep
        return best, moved

    best = loss()
    for _ in range(ROUNDS):
        moved = False
        for rx in heard:
            best, m = best_of(rx, [(g, now[rx][1]) for g in GRID_DB], best)
            moved = moved or m
        if not moved:
            break
    for rx in heard:
        best, _m = best_of(rx, [(now[rx][0], s) for s in SLOPES], best)
    return {rx: t for rx, t in now.items() if t != (0.0, site.n_exp)}
