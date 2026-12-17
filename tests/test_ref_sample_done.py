# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The 1 m Reference card goes on to the next receiver only after at least 15 s and at least 5 readings
(views/calibration.js _refSampleDone, run in node by tests/js/ref_sample_done.mjs; Projects T0389).

The owner, 2026-12-17: "that calibration process forces a 15 second window and continues regardless of how many data
points it gets, seemingly even if it's zero. This process should only continue to the next step when it gets at least
5 data points it can average. Min 15 seconds or 5 data points."
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_WWW = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"


def test_a_sample_needs_15_seconds_and_5_readings():
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    r = subprocess.run([node, str(Path(__file__).parent / "js" / "ref_sample_done.mjs"), str(_WWW)],
                       capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout.strip().splitlines()[-1])
    assert out["limits"] == [15000, 5]
    assert out["done"] == {"at_15s_with_none": False, "at_15s_with_4": False, "at_15s_with_5": True,
                           "at_14_9s_with_9": False, "at_60s_with_4": False, "at_60s_with_5": True}
