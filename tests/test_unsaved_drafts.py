# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The question before a reload throws a draft away, and the Layout view's address-only pins (T0389).

tests/js/unsaved_drafts.mjs runs views/unsaved.js under node: one beforeunload
listener for two module copies, a question only while a registered draft is
unsaved, and a check that throws counts as no unsaved work. It also cuts
_layoutUnsaved and _onlyAddress from the maps.js source and runs each case.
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
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "unsaved_drafts.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], {k: run["cases"][k] for k in run["failures"]}


def test_the_harness_ran_each_part(run: dict) -> None:
    names = list(run["cases"])
    assert any("listener" in n for n in names)
    assert sum("address" in n for n in names) >= 5
    assert sum("saved" in n for n in names) >= 8
