# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""calibration.js _findBeaconAds reads one index for each snapshot (T0389).

A Firefox profile showed _findBeaconAds inside each Calibration → Beacon Tune rebuild: for
each beacon card it upper-cased every advertisement's address again.
tests/js/beacon_ads_index.mjs runs the function, cut from the source, on a small snapshot.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_CAL = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views" / "calibration.js"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "beacon_ads_index.mjs"), str(_CAL)],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], {k: run["cases"][k] for k in run["failures"]}
    assert len(run["cases"]) >= 6
