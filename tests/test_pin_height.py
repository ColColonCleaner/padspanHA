# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""A pinned beacon's height above its floor (fabric beacon_heights_m, T0389).

The owner, 2026-12-16: "there doesn't appear to be an option either on a device's detail popup or on the beacon tune
page to set/change its height on the floor." The poll dropped a pin's height, so it reached neither its own solve nor
its automatic calibration points. Now its solve takes it in place of a carried device's height, its points carry it,
and the panel's row (views/pin_height_ui.js) sets it, in Beacon Tune and in the device dialog.
"""

from __future__ import annotations

import json
import math
import random
import shutil
import subprocess
from pathlib import Path
from types import SimpleNamespace

import pytest

from tests.test_honest_accuracy import S2A, S2F, SCANNERS, ROOMS, make_coord

SPOT, LOW = (9.0, 2.5), 0.2


def _reads(rng, h=LOW):
    """What the receivers hear from a tag at SPOT, h above the floor, receivers at 2.3m: slant distances."""
    out = {}
    for s, (sx, sy) in SCANNERS.items():
        d = math.sqrt((SPOT[0] - sx) ** 2 + (SPOT[1] - sy) ** 2 + (2.3 - h) ** 2)
        out[s] = round(-59.0 - 25.0 * math.log10(max(0.5, d)) + rng.gauss(0.0, 0.5), 1)
    return out


def _placed(pin_height):
    coord = make_coord()
    if pin_height is not None:
        coord._pin_heights = {"tag": pin_height}
    rng = random.Random(3)
    for t in range(30):
        coord._smooth_room("tag", "AA:00:00:00:00:09", {"AA:00:00:00:00:09": _reads(rng)}, S2A, 3, 2, S2F, ROOMS,
                           1000.0 + 10.0 * t)
    p = coord._spatial_position["tag"]
    return p["x_m"], p["y_m"]


def test_a_pinned_beacons_own_height_places_it_nearer_its_spot():
    """A tag on a low shelf, 0.2m up, read as a carried device at 1.0m lands farther from its spot than at its own
    height."""
    assert math.dist(_placed(LOW), SPOT) < math.dist(_placed(None), SPOT)


@pytest.mark.asyncio
async def test_its_automatic_points_carry_its_height():
    coord = make_coord()
    got = []

    async def add_point(point, auto_cap=None):
        got.append(point)
    coord.hass.data["padspan_ha"]["calibration"].async_add_point = add_point
    coord.hass.data["padspan_ha"]["settings"] = SimpleNamespace(data={"beacon_auto_calibrate": True})   # off by default
    pinned = {"tag": {"room": "Office", "floor_id": "main", "x_m": SPOT[0], "y_m": SPOT[1], "z_m": 0.3}}
    result = {"tag": {"key": "tag", "address": "AA:00:00:00:00:09", "room": "Office"}}
    rng = random.Random(5)
    for t in range(6):
        await coord._inject_beacon_calibration(1000.0 + 700.0 * t, pinned, result,
                                               {"AA:00:00:00:00:09": _reads(rng, 0.3)})
    assert got and all(p["device_height_m"] == 0.3 for p in got)
    pinned["tag"]["z_m"] = None
    coord._beacon_autocal_last.clear()
    for t in range(6):
        await coord._inject_beacon_calibration(9000.0 + 700.0 * t, pinned, result,
                                               {"AA:00:00:00:00:09": _reads(rng, 0.3)})
    assert "device_height_m" not in got[-1]                        # no height given: the fit's default


def test_the_panels_height_row_sets_clears_and_keeps_a_value_across_a_redraw():
    """views/pin_height_ui.js run in node (tests/js/pin_height_ui.mjs)."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    root = Path(__file__).resolve().parents[1]
    r = subprocess.run([node, str(root / "tests" / "js" / "pin_height_ui.mjs"), str(root)], capture_output=True,
                       text=True, encoding="utf-8", timeout=120)
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout.strip().splitlines()[-1])
    assert len(out["cases"]) == 6 and all(out["cases"].values()), out["failures"]
