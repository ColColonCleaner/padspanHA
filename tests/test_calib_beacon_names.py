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


@pytest.fixture(scope="module")
def lists() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "beacon_tune_lists.mjs"), str(_ROOT).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_the_drawn_beacon_tune_lists(lists: dict) -> None:
    """calibration.js render() draws Beacon Tune on the dom shim (tests/js/beacon_tune_lists.mjs). The operator:
    'This list is still not sorted by name.' Placed Beacons sorts by the name each card shows, with Details and
    Relocate on each card. BLE Objects for Calibration leaves out what is placed and sorts by name. 'i have to place
    it in order to ignore it': each of its rows has Ignore device, which saves the key in excluded_objects and
    takes the row away (T0389)."""
    assert not lists["failures"], {k: lists["cases"][k] for k in lists["failures"]}
    assert len(lists["cases"]) >= 13


def test_the_whole_beacon_tune_tab_follows_each_poll(lists: dict) -> None:
    """The operator: 'the beacon tune page should keep updating while it's open. Right now only some parts of it do,
    the rest wait until it gets focused' (T0389). At each poll the panel calls the tab's state._liveParts.update():
    BLE Objects for Calibration, the picker, the placed cards and the map follow the new snapshot with no new draw.
    A drag or a held press holds every part back, a focused select holds back its own part, and a focused checkbox
    holds nothing back; the next poll catches up."""
    keys = ("a new poll", "and to the picker", "the placed card reads the new poll", "the map is drawn again",
            "a drag holds", "the next poll after the drag", "a held press", "released, the next poll",
            "a focused picker", "while the other parts", "unfocused, the picker", "a focused checkbox")
    live = {k: v for k, v in lists["cases"].items() if k.startswith(keys)}
    assert len(live) == 12 and all(v == "ok" for v in live.values()), live


def test_a_map_tap_refreshes_the_beacon_list(lists: dict) -> None:
    """A tap on a pin on the drawn map selects its beacon, and the list marks that card at once, not at the next poll
    (T0389). Without the list refresh in the release handler, the last case fails."""
    tap = {k: v for k, v in lists["cases"].items() if k.startswith("a map tap")}
    assert len(tap) == 4 and all(v == "ok" for v in tap.values()), tap
