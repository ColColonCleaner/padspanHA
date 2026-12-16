# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Traceback's New Objects table sorts on the shared table (T0389).

The discovery results were a hand-built table, the newest first. It now draws views/data_table.js sortableTable:
the newest first before any click, a header click sorts in place, and each row keeps the colour of its map pin,
which follows the object's place in the search results. Driven through the real views/traceback.js under node
(tests/js/traceback_harness.mjs). Skipped, not failed, without node.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_HARNESS = _ROOT / "tests" / "js" / "traceback_harness.mjs"
_VIEWS = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"
_NODE = shutil.which("node")

_SCRIPT = """
import { pathToFileURL } from 'node:url';
const H = await import(pathToFileURL(%s).href);
const out = {};
const settle = async () => { for (let i = 0; i < 6; i++) { await H.flush(); await new Promise(r => globalThis._realSetTimeout(r, 5)); } };
const all = (n, acc = []) => { for (const c of n.children || []) { acc.push(c); all(c, acc); } return acc; };
const modeBtn = (root, m) => all(root).find(n => n.getAttribute && n.getAttribute("data-mode") === m);
const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
const objects = [
  { key: "a", address: "AA:01", name: "Alpha", kind: "ble", room: "Den", rssi: -80, first_seen: ago(5) },
  { key: "b", address: "AA:02", name: "Bravo", kind: "ble", room: "Attic", rssi: -50, first_seen: ago(20) },
  { key: "c", address: "AA:03", name: "Charlie", kind: "ibeacon", room: "Kitchen", rssi: -65, first_seen: ago(40) },
];
const { ctx } = H.makeCtx({ wsCall: (t) => t === "padspan_ha/traceback_get" ? { frames: [], range: {} }
  : t === "padspan_ha/traceback_objects" ? { objects: [] } : {} });
ctx.state.live.snapshot.objects.list = objects;
ctx.state._traceback = undefined;
const outer = H.TB.render(ctx);
await settle();
modeBtn(outer, "discovery").click();
await settle();
const tbl = all(outer).find(n => n.tagName === "TABLE" && n.getAttribute("data-table-id") === "traceback-discovery");
out.table = !!tbl;
// Each row: its name and the colour of its name.
const rows = () => all(all(tbl).find(n => n.tagName === "TBODY")).filter(n => n.tagName === "TR").map(tr => {
  const name = all(tr).find(n => n.tagName === "DIV");
  return [name.textContent, (String(name.getAttribute("style") || name.style.cssText || "").match(/color:\\s*(#[0-9a-f]{6})/i) || [])[1]];
});
if (tbl) {
  out.default = rows();
  all(tbl).find(n => n.getAttribute && n.getAttribute("data-sort-key") === "rssi").click();
  out.by_rssi = rows();
  all(tbl).find(n => n.getAttribute && n.getAttribute("data-sort-key") === "name").click();
  out.by_name = rows().map(r => r[0]);
}
console.log(JSON.stringify(out));
""" % json.dumps(str(_HARNESS))


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_the_discovery_table_sorts_and_keeps_each_pin_colour() -> None:
    res = subprocess.run([_NODE, "--input-type=module", "-e", _SCRIPT], capture_output=True,
                         text=True, encoding="utf-8", timeout=90, cwd=str(_ROOT))
    assert res.returncode == 0, f"node failed:\n{res.stderr[-3000:]}"
    out = json.loads(res.stdout.strip().splitlines()[-1])
    assert out["table"], out
    # The newest first, coloured by the place in the results: the pin colours #e879f9, #60a5fa, #f87171.
    assert out["default"] == [["Alpha", "#e879f9"], ["Bravo", "#60a5fa"], ["Charlie", "#f87171"]], out
    # RSSI, the strongest first: each row keeps its own colour.
    assert out["by_rssi"] == [["Bravo", "#60a5fa"], ["Charlie", "#f87171"], ["Alpha", "#e879f9"]], out
    assert out["by_name"] == ["Alpha", "Bravo", "Charlie"], out


def test_one_colour_list_and_no_hand_built_table() -> None:
    src = (_VIEWS / "traceback.js").read_text(encoding="utf-8")
    assert src.count("const DISCO_COLORS = [") == 1
    assert 'createElement("table")' not in src and 'id: "traceback-discovery"' in src
