# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Which page a poll draws again, and when (panel.js _pollTick, T0389).

tests/js/panel_poll.mjs lifts _pollTick from the shipped panel.js and runs it on a
small host with a clock it sets: Overview every poll, Bluetooth every 4.5 s (no poll
redrew it), Follow, Monitor and Receivers every 20 s, Receivers never under a focused
field, Follow's Locate card between those, and a page drawn once never. A failed poll
draws again only a polled page more than 10 s old: a failure on each poll rebuilt
Calibration → Beacon Tune every 10 s.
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


def test_the_poll_draws_each_page_again_as_it_should() -> None:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "panel_poll.mjs"), str(_WWW).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    out = json.loads(lines[-1])
    assert not out["failures"], {k: out["cases"].get(k) for k in out["failures"]}
    assert len(out["cases"]) >= 28
