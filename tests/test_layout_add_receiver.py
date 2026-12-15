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


def test_edit_save_writes_metres_for_a_new_receiver() -> None:
    src = _MAPS.read_text(encoding="utf-8")
    at = src.index("async function _saveLayout(ctx, map){")
    body = src[at: src.index("\n}\n", at)]
    assert "await _metresForNewReceivers(ctx, saved);" in body


def test_layout_offers_add_a_receiver_and_saves_it() -> None:
    src = _MAPS.read_text(encoding="utf-8")
    assert '"data-layout-add-receiver": ""' in src and 't("Add a receiver")' in src
    assert "scanDraft[src] = { x_m: mid[0], y_m: mid[1], z_m: 2.4, floor_id: floorId, _added: true };" in src
    assert "filter(src => _scanMoved(src) || (scanDraft[src]._added && !floorScanners[src]));" in src
