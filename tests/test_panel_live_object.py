# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Each receiver's own iBeacon reads as its own device on the pages that name a point by its key (T0389 A298).

tests/js/panel_live_object.mjs runs panel.js's _nameOf and _liveObjectFor under node. The snapshot sets a receiver's
beacon aside in objects.receiver_beacons, and the index over the live objects must hold it, or every receiver's beacon
shows the stored generic name `iBeacon fde3b150`.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "panel_live_object.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], {k: run["cases"][k] for k in run["failures"]}
    assert len(run["cases"]) >= 8
