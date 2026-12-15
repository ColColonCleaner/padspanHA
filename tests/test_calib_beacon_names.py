# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Calibration names a placed beacon as its list row does, and sorts BLE Objects for Calibration by name (T0389).

tests/js/calib_beacon_names.mjs cuts _bkName from calibration.js and runs it
with device_name.js's pickName under node, and checks the list's sort.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_CAL = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views" / "calibration.js"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "calib_beacon_names.mjs"), str(_ROOT).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], {k: run["cases"][k] for k in run["failures"]}
    assert len(run["cases"]) >= 9


def test_no_beacon_text_falls_back_to_label_or_key_alone() -> None:
    """A placed beacon's label or key is a fallback only behind a live name: _bkName,
    the list rows (pickName) and the map labels (deviceName)."""
    pat = re.compile(r"\b(?:bk|tm\.bk|bkObj|bs\.pendingPlace)\.label \|\| (?:bk|tm\.bk|bkObj|bs\.pendingPlace)\.key")
    live = ("return (bk && (bk.label || bk.key))", "? pickName(obj, bk.key) :", "? deviceName(liveObj, ")
    bare = [ln.strip() for ln in _CAL.read_text(encoding="utf-8").splitlines()
            if pat.search(ln) and not any(s in ln for s in live)]
    assert not bare, bare


def test_the_placed_beacon_list_sorts_by_its_card_names() -> None:
    """The operator: 'This list is still not sorted by name.' The beacon cards follow _bkName order (T0389)."""
    src = _CAL.read_text(encoding="utf-8")
    at = src.index("  function _refreshBeaconList() {")
    body = src[at: src.index("for (const { bk, map } of allEntries)", at)]
    assert "allEntries.sort(" in body and "_bkName(ctx, e.bk)" in body


def test_ble_objects_for_calibration_leaves_out_placed_beacons() -> None:
    """The operator: Placed Beacons already lists each placed beacon, so BLE Objects for
    Calibration shows only the others, and the placed cards get Details (T0389)."""
    src = _CAL.read_text(encoding="utf-8")
    at = src.index("  function _refreshAvailable() {")
    avail = src[at: src.index("\n  _refreshAvailable();\n", at)]
    assert "const visibleObjs = bleObjs.filter(o => !pinnedKeys.has(o.key));" in avail
    assert 't("{n} placed"' in avail
    assert "isPinned" not in avail and 't("Relocate")' not in avail and 't("Placed")' not in avail
    at = src.index("  function _refreshBeaconList() {")
    cards = src[at: src.index('rmBtn.textContent = t("Unplace");', at)]
    assert 't("Details")' in cards and "ctx.actions.showObjectDetail(obj || { key: bk.key" in cards
    assert 't("Relocate")' in cards and "bs._relocating = { bkId: bk.id, mapId: map.id };" in cards


def test_a_device_that_is_not_placed_can_be_ignored() -> None:
    """The operator: 'i have to place it in order to ignore it'. Each row of BLE Objects for
    Calibration has Ignore device, which adds the key to excluded_objects (T0389)."""
    src = _CAL.read_text(encoding="utf-8")
    at = src.index("  function _refreshAvailable() {")
    avail = src[at: src.index("\n  _refreshAvailable();\n", at)]
    assert 'ignoreBtn.textContent = t("Ignore device");' in avail
    assert "await ctx.actions.settingsSet({ excluded_objects: list });" in avail
    assert "!ignored.has(o.key)" in avail


def test_a_map_tap_refreshes_the_beacon_list() -> None:
    src = _CAL.read_text(encoding="utf-8")
    at = src.index("_autoSaveAndStartTimer(bkObj, mapId);")
    assert "_refreshBeaconList();" in src[at: src.index("};", at)]
