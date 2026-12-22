# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The panel's dialog tells its opener about each close, run through the shipped panel.js (T0389).

tests/js/panel_modal.mjs lifts panel.js _openModal and _closeModal and runs them: the Close button, Escape, a click
on the backdrop, a dialog replaced by another, a second close, and an opener that throws. views/ask.js answers "no"
through this callback. The test that this file replaces checked two lines of panel.js as text, and passed whatever
those lines did; on a copy of panel.js without the callback in _closeModal, this harness fails 5 of its 9 cases."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_WWW = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "panel_modal.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_close_reaches_the_opener_once(run) -> None:
    assert len(run["cases"]) == 9, sorted(run["cases"])
    assert not run["failures"], json.dumps(run["failures"], indent=2, ensure_ascii=False)
