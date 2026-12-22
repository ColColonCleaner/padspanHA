# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Pure Live (views/purelive.js) with "Overview shows the Atlas" on, and its receiver counts (T0389).

The operator: `The live tracker page is empty.` With the Atlas as Overview, overview.render gives the
Atlas, which holds no [data-padspan-map], so Pure Live mounted no map. Each receiver also showed 0,
because only ESPresense and Tasmota scanners carry device_count.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_VIEWS = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"
_PL = _VIEWS / "purelive.js"
_NODE = shutil.which("node")

_HARNESS = r"""
const src = require("fs").readFileSync(process.argv[1], "utf8").replace(/\r\n/g, "\n");
const a = src.indexOf("const HEARD_NOW_S = 60;");
const b = src.indexOf("\n}\n", src.indexOf("export function heardCount(ctx, r) {"));
const heardCount = new Function(src.slice(a, b + 2).replace("export function", "function") + "\nreturn heardCount;")();
const ads = [
  { source: "R1", address: "aa:bb", age_s: 3 }, { source: "R1", address: "AA:BB", age_s: 1 },
  { source: "R1", address: "CC:DD", age_s: 90 }, { source: "R2", address: "EE:FF", age_s: 5 },
  { source: "R2", address: null }, { address: "11:22" },
];
const ctx = { state: { live: { snapshot: { ble: { advertisements: ads } } } } };
console.log(JSON.stringify({
  r1: heardCount(ctx, { source: "R1" }), r2: heardCount(ctx, { source: "R2" }), r3: heardCount(ctx, { source: "R3" }),
  own: heardCount(ctx, { source: "R1", device_count: 7 }),
  none: heardCount({ state: {} }, { source: "R1" }),
}));
"""


@pytest.fixture(scope="module")
def mounted() -> dict:
    """tests/js/purelive_map_counts.mjs mounts Pure Live: its map from the overview's renderClassic (from render on
    an overview without it), and each receiver's count, tooltip and strip line from heardCount. A mutant on ov.render
    alone, or a count or strip line on device_count, fails a case (T0389)."""
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "purelive_map_counts.mjs"), str(_VIEWS.parent)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert res.returncode == 0, res.stdout + res.stderr
    return json.loads(res.stdout.strip().splitlines()[-1])


def test_pure_live_takes_the_classic_overview_map(mounted) -> None:
    assert not mounted["failures"], mounted
    assert sorted(k for k in mounted["cases"] if k.startswith("map:")) == [
        "map: an overview with render alone gives its map", "map: the classic Overview's map, with the Atlas on Overview"]
    assert "export function renderClassic(ctx){" in (_VIEWS / "overview.js").read_text(encoding="utf-8")


def test_each_receiver_count_reads_heard_count(mounted) -> None:
    assert not mounted["failures"], mounted
    assert sorted(k for k in mounted["cases"] if k.startswith("counts:")) == [
        "counts: each receiver's count", "counts: each receiver's tooltip", "counts: the strip under the map"]
    assert all(v == "ok" for v in mounted["cases"].values()), mounted["cases"]


def test_heard_count_counts_recent_distinct_addresses() -> None:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, "-e", _HARNESS, str(_PL)], capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert res.returncode == 0, res.stderr[-2000:]
    got = json.loads(res.stdout.strip().splitlines()[-1])
    assert got == {"r1": 1, "r2": 1, "r3": 0, "own": 7, "none": 0}
