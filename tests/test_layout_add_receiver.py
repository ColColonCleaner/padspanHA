# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""A receiver with only a pin on a plan gets a place in metres (T0389).

The operator: `How can there be no position when hci0 is on a floor plan?` and
`i can add it to the Edit screen, but not the others.` Mapping → Edit's save now
writes metres for each pinned receiver that has none, and Mapping → Layout offers
Add a receiver for each receiver Home Assistant reports with no place yet.
tests/js/layout_add_receiver.mjs runs the helpers cut from maps.js.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_MAPS = _WWW / "views" / "maps.js"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "layout_add_receiver.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], {k: run["cases"][k] for k in run["failures"]}
    assert len(run["cases"]) >= 10


def _harness(name: str) -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / name), str(_MAPS.parent)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    return json.loads(lines[-1])


def test_edit_save_writes_metres_for_a_new_receiver() -> None:
    """tests/js/maps_edit_tools.mjs presses Mapping → Edit's Save Layout on a placed plan: the receiver pinned with no
    metres gets its place from its pin, and a receiver that has one is left alone. Without the call in the save, it
    fails."""
    got = _harness("maps_edit_tools.mjs")
    ran = {k: v["ok"] for k, v in got.items() if k.startswith("save layout:")}
    assert len(ran) == 2 and all(ran.values()), ran


def test_layout_offers_add_a_receiver_and_saves_it() -> None:
    """tests/js/maps_layout_rooms.mjs draws Mapping → Layout: it offers each receiver with no place and not ignored,
    puts the one added in the middle of the floor's rooms, and Save corrections writes it. With the added receiver
    left out of the save, it fails."""
    cases = _harness("maps_layout_rooms.mjs")["cases"]
    ran = {k: v for k, v in cases.items() if k.startswith("receiver:")}
    assert len(ran) == 3 and all(v == "ok" for v in ran.values()), ran
