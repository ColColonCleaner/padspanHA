# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The Cleanup card (views/cleanup_card.js), RUN by tests/js/cleanup_card.mjs against a fake connection, and where it
is mounted: the robot's card and Calibration (the owner, 2026-12-11: "Put that card in both locations"), for an
administrator only.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_SCRIPT = Path(__file__).parent / "js" / "cleanup_card.mjs"
_NODE = shutil.which("node")
_CASES = ["closed", "list", "point", "undo", "worse", "radio", "evidence", "german"]


@pytest.fixture(scope="module")
def run():
    if _NODE is None:
        pytest.skip("node is not installed")
    r = subprocess.run([_NODE, str(_SCRIPT), str(_WWW)], capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert r.returncode == 0, r.stdout + r.stderr
    return json.loads(r.stdout.strip().splitlines()[-1])


@pytest.mark.parametrize("case", _CASES)
def test_cleanup_card(run, case):
    assert run["cases"].get(case) is True, json.dumps([f for f in run["failures"] if f["name"] == case], indent=1)[:4000]


def test_every_case_ran(run):
    assert set(run["cases"]) == set(_CASES), sorted(set(run["cases"]) ^ set(_CASES))


def test_it_is_mounted_in_both_places_for_an_administrator_only():
    card = (_WWW / "views" / "robovac_card.js").read_text(encoding="utf-8")
    cal = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert "cleanup_card.js" in card and "CU.createCleanupCard(" in card
    # Calibration → Model, drawn (tests/js/beacon_tune_lists.mjs, T0389): an administrator's only, shown only with
    # robot vacuum readings, asked for that evidence alone. Each gate removed fails a case.
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "beacon_tune_lists.mjs"), str(_ROOT).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    ran = {k: v for k, v in json.loads(lines[-1])["cases"].items() if k.startswith("cleanup card:")}
    assert len(ran) == 3 and all(v == "ok" for v in ran.values()), ran
    # Its questions in the panel's own dialog (T0389); the robot's card shows it with no evidence check.
    assert "ask: (q, yes) => ask(ctx, { text: q, yes })" in cal
    assert "onlyWithEvidence" not in card
    # On the robot's card it sits after What the robot found, which is drawn only for an administrator off a wall.
    assert card.index("F.foundPart(") < card.index("sheet.appendChild(st.cleanup.node)") < card.index("B.beaconPart(")
    assert "kit.openCleanup" in card                          # What the robot found opens it


def test_it_sends_only_the_cleanup_commands():
    src = (_WWW / "views" / "cleanup_card.js").read_text(encoding="utf-8")
    calls = set(re.findall(r'call\("([a-z_]+)"', src))
    assert calls == {"cleanup_get", "cleanup_preview", "cleanup_act", "cleanup_radio_act", "cleanup_undo"}, calls
    assert "fetch(" not in src and "/api/" not in src
