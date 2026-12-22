// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Calibration's beacon names and list order (calibration.js, T0389): _bkName
// gives a placed beacon the name its list row shows, never an address while a
// name is known.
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

const fridge = { key: "BLE:D2:B2:5A:5A:5A:18", address: "D2:B2:5A:5A:5A:18", best_name: "Climate - Refrigerator Level 1", name_source: "user" };
const ctx = { state: { live: { snapshot: { objects: { list: [fridge] } } } } };
check("a live device gives its name, not the address",
  _bkName(ctx, { key: fridge.key, label: "" }), "Climate - Refrigerator Level 1");
check("a live device's name wins over an address label",
  _bkName(ctx, { key: fridge.key, label: "D2:B2:5A:5A:5A:18" }), "Climate - Refrigerator Level 1");
check("with no live device, the saved label",
  _bkName(ctx, { key: "BLE:D0:B4:5A:5A:5A:1A", label: "Climate - Deck" }), "Climate - Deck");
check("with no live device and no label, the key",
  _bkName(ctx, { key: "BLE:D0:B4:5A:5A:5A:1A" }), "D0:B4:5A:5A:5A:1A");
check("nothing known gives the fallback", _bkName({ state: {} }, null, "beacon"), "beacon");
check("no snapshot yet gives the saved label",
  _bkName({ state: {} }, { key: fridge.key, label: "Fridge" }), "Fridge");

// nameOfKey (device_name.js): the panel's nameOf when there is one, else the live list.
check("the panel's nameOf answers when present",
  nameOfKey({ helpers: { nameOf: (k, l) => `named:${k}:${l}` } }, "K", "L"), "named:K:L");
check("an address label is not a name, and the key shows with no ble: prefix",
  nameOfKey({ state: {} }, "BLE:D0:B4:5A:5A:5A:1A", "D0:B4:5A:5A:5A:1A"), "D0:B4:5A:5A:5A:1A");
check("a live device found by its address", nameOfKey(ctx, "d2:b2:5a:5a:5a:18"), "Climate - Refrigerator Level 1");

// The lists' order runs in the drawn page: tests/js/beacon_tune_lists.mjs.

console.log(JSON.stringify({ cases, failures }));
