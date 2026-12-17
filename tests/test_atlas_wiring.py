# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The Atlas builder's map wiring (maps.js _wireLightsBuild), run in node by tests/js/atlas_wiring.mjs on one stage
wired again, as rebuildISO does after every drawing: the stage holds each listener once, and its handlers act on the
newest build (Projects T0389 A182). Before, the picker added a stage listener at each wiring, and the key handler
cleared the first build's placement queue."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_NODE = shutil.which("node")


def test_a_stage_wired_again_keeps_one_set_of_listeners_and_the_newest_build() -> None:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "atlas_wiring.mjs"), str(_WWW).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    out = json.loads(lines[-1])
    assert not out["failures"], {k: out["cases"].get(k) for k in out["failures"]}
    assert len(out["cases"]) == 2
