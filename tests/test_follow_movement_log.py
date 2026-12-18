# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Follow's movement log sorts on the shared table (T0389).

The log was a hand-built table, the newest move first. It now draws views/data_table.js sortableTable: the newest
first before any click, Time and Room sort on a header click, and a first-ever room still says "First seen". Driven
through the real views/follow.js under node, with the movement entries already loaded. Skipped, not failed, without
node.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import time
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_VIEWS = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"
_NODE = shutil.which("node")

_SCRIPT = """
import { pathToFileURL } from 'node:url';
const H = await import(pathToFileURL(%(harness)s).href);
const DT = await import(new URL("data_table.js", pathToFileURL(%(views)s + "/")).href);
const FOLLOW = await import(new URL("follow.js", pathToFileURL(%(views)s + "/")).href);
const el = H.el;
const find = (n, p) => { if (p(n)) return n; for (const c of n.childNodes || []) { const h = find(c, p); if (h) return h; } return null; };
const findAll = (n, p, acc = []) => { if (p(n)) acc.push(n); for (const c of n.childNodes || []) findAll(c, p, acc); return acc; };
const helpers = new Proxy({ el, esc: (s) => String(s ?? ""), helpBtn: () => el("button", {}, "?"),
  radioShortId: (s) => s, isScanner: () => false, radioName: (s) => s }, { get: (t, k) => (k in t ? t[k] : () => "") });
const actions = new Proxy({ wsCall: async () => ({ entries: [] }), renderRooms: () => {}, followedHas: () => false },
  { get: (t, k) => (k in t ? t[k] : () => {}) });
const tag = { key: "tag1", address: "AA:TAG", room: "Den", identified: true, user_label: "Keys", x_m: 0, y_m: 0, floor_id: "main" };
const ctx = { hass: { states: {} }, helpers, actions, state: {
  view: "follow", complexity: "advanced",
  model: { floors: [{ id: "main", name: "Main", level: 0 }], areas: [], room_adjacency: {} },
  settings: { tier: "pro" },
  live: { snapshot: { ble: { radios: [], advertisements: [] }, objects: { list: [tag] } } },
  dataMode: "live", followAddr: "AA:TAG", followAlertConfig: {},
  _followMovementKey: "tag1", _followMovementAt: %(now_ms)s,
  _followMovementEntries: [
    { ts: 1000, to: "Kitchen" },
    { ts: 2000, from: "Kitchen", to: "Attic" },
    { ts: 3000, from: "Attic", to: "Den" },
  ] } };
DT.resetSorts();
const out = {};
const root = FOLLOW.render(ctx);
const tbl = find(root, (n) => n.tagName === "TABLE" && n.getAttribute && n.getAttribute("data-table-id") === "follow-movement-log");
const rooms = () => findAll(find(tbl, (n) => n.tagName === "TBODY"), (n) => n.tagName === "TR")
  .map((tr) => findAll(tr, (n) => n.tagName === "TD")[1].textContent);
out.table = !!tbl;
out.hand_built = findAll(root, (n) => n.tagName === "TABLE" && !n.getAttribute("data-table-id")).length;
if (tbl) {
  out.default = rooms();
  out.first_seen = /First seen/.test(tbl.textContent);
  find(tbl, (n) => n.getAttribute && n.getAttribute("data-sort-key") === "room").click();
  out.by_room = rooms();
  out.from_sorts = !!find(tbl, (n) => n.getAttribute && n.getAttribute("data-sort-key") === "from");
}
console.log(JSON.stringify(out));
"""


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_the_log_sorts_on_the_shared_table() -> None:
    src = _SCRIPT % {"harness": json.dumps(str(_ROOT / "tests" / "js" / "traceback_harness.mjs")),
                     "views": json.dumps(str(_VIEWS)), "now_ms": int(time.time() * 1000)}
    res = subprocess.run([_NODE, "--input-type=module", "-e", src], capture_output=True,
                         text=True, encoding="utf-8", timeout=90, cwd=str(_ROOT))
    assert res.returncode == 0, f"node failed:\n{res.stderr[-3000:]}"
    out = json.loads(res.stdout.strip().splitlines()[-1])
    assert out["table"], out
    assert out["hand_built"] == 0, out
    assert out["default"] == ["Den", "Attic", "Kitchen"], out          # the newest first
    assert out["first_seen"], out
    assert out["by_room"] == ["Attic", "Den", "Kitchen"], out          # by name, A to Z
    assert not out["from_sorts"], out                                  # the detail column has no sort


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_new_entries_draw_the_log_card_again_in_place() -> None:
    """T0389 Plan step 6: a refresh that brings something new replaces the log card inside the page, with no page
    redraw; an unchanged refresh changes nothing."""
    script = _SCRIPT.replace("renderRooms: () => {}", "renderRooms: () => { renders++; }").replace(
        "wsCall: async () => ({ entries: [] })", "wsCall: async () => ({ entries: NEW })")
    script = script.replace("const helpers = ", "let renders = 0;\nconst NEW = [{ ts: 4000, from: \"Den\", to: \"Garage\" }];\nconst helpers = ", 1)
    script = script.split("DT.resetSorts();")[0] + """DT.resetSorts();
const out = {};
ctx.state._followMovementAt = 0;                       // stale: this render fetches again
const page = FOLLOW.render(ctx);
const before = ctx.state._followLogCard;
for (let i = 0; i < 5; i++) await new Promise(r => (globalThis._realSetTimeout || setTimeout)(r, 0));   // the shim queues setTimeout
const after = ctx.state._followLogCard;
// The page's own children (the shim keeps a removed node's parentNode, unlike a browser).
out.replaced = !!before && !!after && after !== before && page.children.includes(after) && !page.children.includes(before);
out.garage = /Garage/.test(after ? after.textContent : "");
out.renders = renders;
console.log(JSON.stringify(out));
"""
    src = script % {"harness": json.dumps(str(_ROOT / "tests" / "js" / "traceback_harness.mjs")),
                    "views": json.dumps(str(_VIEWS)), "now_ms": int(time.time() * 1000)}
    res = subprocess.run([_NODE, "--input-type=module", "-e", src], capture_output=True,
                         text=True, encoding="utf-8", timeout=90, cwd=str(_ROOT))
    assert res.returncode == 0, f"node failed:\n{res.stderr[-3000:]}"
    out = json.loads(res.stdout.strip().splitlines()[-1])
    assert out == {"replaced": True, "garage": True, "renders": 0}, out


def test_no_hand_built_table_is_left() -> None:
    src = (_VIEWS / "follow.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src and 'id: "follow-movement-log"' in src
