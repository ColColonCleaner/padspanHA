# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The AR check of Calibration's Walk tab says what a view can do before a walking calibration depends on it (T0389).

tests/js/calibration_ar.mjs runs views/calibration_ar.js under node with a stand-in browser: the engine from the user
agent, whether WebXR and `immersive-ar` are there, and a short session on a fake XR.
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
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "calibration_ar.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], run["failures"]
    assert len(run["cases"]) >= 20


def test_the_walk_tab_shows_the_check_and_its_words_are_in_the_calibration_group() -> None:
    walk = (_WWW / "views" / "calibration_walk.js").read_text(encoding="utf-8")
    assert "calibration_ar.js" in walk and "renderArCheck" in walk
    coverage = (_ROOT / "scripts" / "i18n_coverage.py").read_text(encoding="utf-8")
    assert '"views/calibration_ar.js"' in coverage
