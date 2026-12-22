# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""panel.js isScanner looks objects up in one index for each receiver list (T0389).

A Firefox profile showed the old loop inside each Calibration → Beacon Tune rebuild: for
each object it upper-cased every receiver's source and name again.
tests/js/scanner_index.mjs compares the index with the old loop on 6000 objects.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_PANEL = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "panel.js"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "scanner_index.mjs"), str(_PANEL)],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], run


def test_the_helper_uses_the_index() -> None:
    src = _PANEL.read_text(encoding="utf-8")
    assert "isScanner: (obj)=>isScannerIn(scannerIndex((self.state.live?.snapshot?.ble?.radios) || []), obj)," in src
