# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The 3D house of the AR walk (T0389): taken out of Live Aboard's view as plain triangles, once, off the screen.

tests/js/ar_walk_house.mjs runs views/ar_walk_house.js with a stand-in view, and tests/js/live_aboard_export.mjs runs the
triangle export on real three.js objects. The export's call on the real view runs in tests/js/live_aboard_walk.mjs.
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


def _run(harness: str) -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / harness), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


@pytest.mark.parametrize("harness,minimum", [("ar_walk_house.mjs", 10), ("live_aboard_export.mjs", 12)])
def test_every_case_passes(harness: str, minimum: int) -> None:
    out = _run(harness)
    assert not out["failures"], out["failures"]
    assert len(out["cases"]) >= minimum
