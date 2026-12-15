// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Calibration's beacon names and list order (calibration.js, T0389): _bkName
// gives a placed beacon the name its list row shows, never an address while a
// name is known, and BLE Objects for Calibration sorts by name.
//
// usage: calib_beacon_names.mjs <repo-root>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ROOT = process.argv[2];
if (!ROOT) { console.error("usage: calib_beacon_names.mjs <repo-root>"); process.exit(2); }
const { install } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
const VIEWS = ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/";
const { pickName, nameOfKey } = await import(pathToFileURL(VIEWS + "device_name.js").href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(VIEWS + "calibration.js", "utf-8").replace(/\r\n/g, "\n");
const a = src.indexOf("function _bkName(ctx, bk, fallback = \"\") {");
const b = src.indexOf("\n}\n", a);
if (a < 0 || b < 0) throw new Error("calibration.js has no _bkName");
const _bkName = new Function("nameOfKey", src.slice(a, b + 2) + "\nreturn _bkName;")(nameOfKey);

const fridge = { key: "BLE:E2:4C:58:25:DE:D3", address: "E2:4C:58:25:DE:D3", best_name: "Climate - Refrigerator Level 1", name_source: "user" };
const ctx = { state: { live: { snapshot: { objects: { list: [fridge] } } } } };
check("a live device gives its name, not the address",
  _bkName(ctx, { key: fridge.key, label: "" }), "Climate - Refrigerator Level 1");
check("a live device's name wins over an address label",
  _bkName(ctx, { key: fridge.key, label: "E2:4C:58:25:DE:D3" }), "Climate - Refrigerator Level 1");
check("with no live device, the saved label",
  _bkName(ctx, { key: "BLE:F0:D5:7D:76:56:09", label: "Climate - Deck" }), "Climate - Deck");
check("with no live device and no label, the key",
  _bkName(ctx, { key: "BLE:F0:D5:7D:76:56:09" }), "F0:D5:7D:76:56:09");
check("nothing known gives the fallback", _bkName({ state: {} }, null, "beacon"), "beacon");
check("no snapshot yet gives the saved label",
  _bkName({ state: {} }, { key: fridge.key, label: "Fridge" }), "Fridge");

// nameOfKey (device_name.js): the panel's nameOf when there is one, else the live list.
check("the panel's nameOf answers when present",
  nameOfKey({ helpers: { nameOf: (k, l) => `named:${k}:${l}` } }, "K", "L"), "named:K:L");
check("an address label is not a name, and the key shows with no ble: prefix",
  nameOfKey({ state: {} }, "BLE:F0:D5:7D:76:56:09", "F0:D5:7D:76:56:09"), "F0:D5:7D:76:56:09");
check("a live device found by its address", nameOfKey(ctx, "e2:4c:58:25:de:d3"), "Climate - Refrigerator Level 1");

// The list's order: by name, whatever order the snapshot sends.
const line = src.split("\n").find(l => l.includes("visibleObjs.sort("));
check("the shown list sorts by pickName", !!line && line.includes("pickName(a, a.key"), true);
const objs = [
  { key: "k3", best_name: "Washing Machine", name_source: "user" },
  { key: "k1", best_name: "Climate - Deck", name_source: "user" },
  { key: "k2", best_name: "climate - basement 4", name_source: "user" },
  { key: "k4", best_name: "Climate - Basement 10", name_source: "user" },
];
const cmp = (x, y) => String(pickName(x, x.key || "")).localeCompare(String(pickName(y, y.key || "")), undefined, { sensitivity: "base", numeric: true })
  || String(x.key || "").localeCompare(String(y.key || ""));
check("by name, with no regard to case, and numbers in number order",
  [...objs].sort(cmp).map(o => o.key), ["k2", "k4", "k1", "k3"]);
check("the same set in another order sorts the same", [...objs].reverse().sort(cmp).map(o => o.key), ["k2", "k4", "k1", "k3"]);

console.log(JSON.stringify({ cases, failures }));
