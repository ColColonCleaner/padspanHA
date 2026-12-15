// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// A receiver that has only a pin on a plan gets a place in metres (T0389):
// maps.js _metresForNewReceivers after Mapping → Edit's save, _roomsMiddle for
// Layout's Add a receiver, and _layoutUnsaved for a receiver added but not saved.
// Each is cut from maps.js and run. The Tune planner is a stand-in that records
// what it is given; tests/test_beacon_tune_save.py covers the real one.
//
// usage: layout_add_receiver.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";

const WWW = process.argv[2];
const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "views", "maps.js"), "utf-8").replace(/\r\n/g, "\n");
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`maps.js has no ${from}`);
  return src.slice(a, b);
};
const metresSrc = cut("export async function _metresForNewReceivers(", "\n}\n").replace("export async function", "async function") + "\n}\n";
const middleSrc = cut("export function _roomsMiddle(", "\n}\n").replace("export function", "function") + "\n}\n";
const layoutSrc = cut("export function _layoutUnsaved(", "\nfunction _watchMapsDrafts(").replace("export function", "function");

const planned = [];
const TSP = {
  tuneDiffMapDraft: (map, rows, spm, tf, base, missing) => {
    planned.push({ rows: rows.map(r => r.source), missing });
    if (map.id === "noscale") return { writes: [], refused: true };
    return { writes: rows.map(r => ({ source: r.source, x_m: r.x * 10, y_m: r.y * 10, floor_id: "up" })), refused: false };
  },
};
const { _metresForNewReceivers, _roomsMiddle, _layoutUnsaved } =
  new Function("TSP", metresSrc + middleSrc + layoutSrc + "\nreturn { _metresForNewReceivers, _roomsMiddle, _layoutUnsaved };")(TSP);

function ctx(spm) {
  const calls = [];
  return {
    calls,
    state: { dataMode: "live", model: { scanner_positions_m: spm, map_transforms: {} } },
    actions: {
      wsCall: async (type, data) => { calls.push([type, data]); },
      modelRefresh: async () => { calls.push(["refresh"]); },
    },
  };
}

const map = { id: "m1", receivers: [{ source: "HCI0", x: 0.5, y: 0.8 }, { source: "KIOSK", x: 0.1, y: 0.1 }] };
let c = ctx({ KIOSK: { x_m: 1, y_m: 1, floor_id: "up" } });
let n = await _metresForNewReceivers(c, map);
check("only a receiver with no metres is converted", planned.at(-1), { rows: ["HCI0"], missing: true });
check("its place is written, then the model is read again", c.calls,
  [["padspan_ha/fabric_scanner_position_set", { source: "HCI0", x_m: 5, y_m: 8, floor_id: "up" }], ["refresh"]]);
check("the count of receivers written", n, 1);

c = ctx({ HCI0: { x_m: 5, y_m: 8 }, KIOSK: { x_m: 1, y_m: 1 } });
n = await _metresForNewReceivers(c, map);
check("every receiver already has metres: nothing is written", [n, c.calls], [0, []]);

c = ctx({});
n = await _metresForNewReceivers(c, { ...map, id: "noscale" });
check("a plan with no readable scale writes nothing", [n, c.calls], [0, []]);

c = ctx({});
c.state.dataMode = "sample";
check("Sample mode writes nothing", await _metresForNewReceivers(c, map), 0);

check("the centre point for a box around two rooms", _roomsMiddle({
  a: { type: "poly", points_m: [[0, 0], [4, 0], [4, 2], [0, 2]] },
  b: { type: "circle", cx_m: 8, cy_m: 6, r_m: 1 },
}), [4, 3]);
check("no room: the origin", _roomsMiddle({}), [0, 0]);

check("a receiver added and not saved is unsaved",
  _layoutUnsaved({ _roomsScannerDraft: { HCI0: { x_m: 1, y_m: 1, _added: true } } }, { scanner_positions_m: {} }), true);
check("a draft equal to the saved places is not unsaved",
  _layoutUnsaved({ _roomsScannerDraft: { K: { x_m: 1, y_m: 1 } } }, { scanner_positions_m: { K: { x_m: 1, y_m: 1 } } }), false);

console.log(JSON.stringify({ cases, failures }));
