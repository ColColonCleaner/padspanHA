# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""views/parts.js, run in node by tests/js/parts.mjs: a page as a set of parts, each drawn again on its own, with the
guards that Calibration → Beacon Tune had inline (Projects T0389 Plan step 6)."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_NODE = shutil.which("node")


def test_the_parts_module_draws_each_part_again_on_its_own() -> None:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "parts.mjs"), str(_WWW).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    out = json.loads(lines[-1])
    assert not out["failures"], {k: out["cases"].get(k) for k in out["failures"]}
    assert len(out["cases"]) >= 16
