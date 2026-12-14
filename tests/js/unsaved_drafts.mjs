// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The question before a reload throws a draft away (views/unsaved.js, T0389),
// the Layout view's unsaved test (maps.js _layoutUnsaved), and the test for a
// pin label that is only an address (maps.js _onlyAddress), run for real.
//
// usage: unsaved_drafts.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WWW = process.argv[2];
const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

// unsaved.js: one listener on window, shared by two module copies.
const listeners = [];
globalThis.window = { addEventListener: (type, fn) => listeners.push([type, fn]) };
const url = pathToFileURL(join(WWW, "views", "unsaved.js")).href;
const U = await import(url + "?b=1");
const U2 = await import(url + "?b=2");
let dirty = false;
U.watchUnsaved("a", () => dirty);
U2.watchUnsaved("b", () => { throw new Error("a screen that is gone"); });
const unloads = listeners.filter(l => l[0] === "beforeunload");
check("one listener for two module copies", unloads.length, 1);
const ev = () => ({ prevented: false, returnValue: undefined, preventDefault() { this.prevented = true; } });
let e = ev();
unloads[0][1](e);
check("no unsaved draft: no question", [e.prevented, e.returnValue], [false, undefined]);
dirty = true;
e = ev();
unloads[0][1](e);
check("an unsaved draft: the browser asks", [e.prevented, e.returnValue], [true, ""]);
check("the second module copy reads the first copy's check", U2.anyUnsaved(), true);
U.watchUnsaved("a", () => false);
check("a check under the same key replaces the old one", U.anyUnsaved(), false);

// maps.js helpers, cut from its source text.
const src = readFileSync(join(WWW, "views", "maps.js"), "utf-8").replace(/\r\n/g, "\n");
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`maps.js has no ${from}`);
  return src.slice(a, b);
};
const addrSrc = cut("const _ADDR_RE", "\n}\n") + "\n}\n";
const layoutSrc = cut("export function _layoutUnsaved(", "\nfunction _watchMapsDrafts(").replace("export function", "function");
const { _onlyAddress, _layoutUnsaved } = new Function(addrSrc + layoutSrc + "\nreturn { _onlyAddress, _layoutUnsaved };")();

check("an address label is only an address", _onlyAddress("44:17:93:99:16:6E", "44:17:93:99:16:6E"), true);
check("an address with dashes is only an address", _onlyAddress("aa-bb-cc-dd-ee-ff", "x"), true);
check("an empty label is only an address", _onlyAddress("  ", "x"), true);
check("a label equal to its key is only an address", _onlyAddress("irk:abc", "IRK:ABC"), true);
check("a name is not an address", _onlyAddress("LKiosk - Office", "80:30:49:CD:E3:3A"), false);
check("a maker name with an address end is not only an address", _onlyAddress("Apple device · 8A:3B:63", "k"), false);

const poly = (x) => ({ type: "poly", points_m: [[x, 0], [1, 0], [1, 1]] });
const model = {
  scanner_positions_m: { A: { x_m: 1, y_m: 1 } },
  beacon_positions_m: { B: { x_m: 2, y_m: 2 } },
  rf_barriers_m: [{ id: "w1", points_m: [[0, 0], [1, 0]] }],
};
check("no draft is saved work", _layoutUnsaved({}, model), false);
check("an unchanged room is saved", _layoutUnsaved({ _roomsDraft: { K: poly(0) }, _roomsOrig: { K: poly(0) } }, model), false);
check("a changed room is unsaved", _layoutUnsaved({ _roomsDraft: { K: poly(0.5) }, _roomsOrig: { K: poly(0) } }, model), true);
check("a changed room in a candidate view is unsaved",
  _layoutUnsaved({ _roomsCandDraft: { rooms: { K: poly(0.5) }, orig: { K: poly(0) } } }, model), true);
check("a receiver moved 2 cm is unsaved", _layoutUnsaved({ _roomsScannerDraft: { A: { x_m: 1.02, y_m: 1 } } }, model), true);
check("a receiver moved 0.5 mm is saved", _layoutUnsaved({ _roomsScannerDraft: { A: { x_m: 1.0005, y_m: 1 } } }, model), false);
check("a receiver that the house no longer holds is no unsaved work",
  _layoutUnsaved({ _roomsScannerDraft: { Z: { x_m: 5, y_m: 5 } } }, model), false);
check("a moved beacon is unsaved", _layoutUnsaved({ _roomsBeaconDraft: { B: { x_m: 3, y_m: 2 } } }, model), true);
check("a changed wall is unsaved", _layoutUnsaved({ _roomsBarrierDraft: [{ id: "w1", points_m: [[0, 0], [2, 0]] }] }, model), true);
check("an unchanged wall is saved", _layoutUnsaved({ _roomsBarrierDraft: [{ id: "w1", points_m: [[0, 0], [1, 0]] }] }, model), false);

console.log(JSON.stringify({ cases, failures }));
