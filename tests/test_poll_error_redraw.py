# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""_pollTick's failure branch (panel.js), RUN rather than read (T0389).

A Firefox profile showed Calibration → Beacon Tune rebuilt every 10 s, up to
1.5 s each, because each poll threw and the catch redrew any view at once.
tests/js/poll_error_redraw.mjs runs the real _pollTick and _notePollError.
Health shows the kept failure (views/health.js).
"""

from __future__ import annotations

import re
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_SCRIPT = Path(__file__).parent / "js" / "poll_error_redraw.mjs"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> subprocess.CompletedProcess:
    if _NODE is None:
        pytest.skip("node is not installed")
    return subprocess.run([_NODE, str(_SCRIPT), str(_WWW / "panel.js")],
                          capture_output=True, text=True, encoding="utf-8", timeout=60)


def test_every_case_passes(run) -> None:
    assert run.returncode == 0, f"{run.stdout}\n{run.stderr[-2000:]}"


def test_the_harness_ran_its_cases(run) -> None:
    m = re.search(r"(\d+) passed, (\d+) failed", run.stdout)
    assert m and int(m.group(1)) >= 5, run.stdout


def test_health_shows_the_kept_failure() -> None:
    src = (_WWW / "views" / "health.js").read_text(encoding="utf-8")
    assert "ctx.state.timing.pollFailStreak && ctx.state.timing.lastPollError" in src
    assert 't("The live poll failed {n} times in a row. Last error: {message} ({where})"' in src
