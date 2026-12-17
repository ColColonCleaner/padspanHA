// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The functions that views/maps.js exports, RUN (Projects T0389: a text check made a run, one function at a time).
//
// usage: maps_exports.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: maps_exports.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
const MAPS = await import(pathToFileURL(join(WWW, "views", "maps.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

// _rxPlacedInMetres: Mapping → Edit locks the pin of a receiver that has metres (tests/test_redraw_plan_pins.py).
{
  const ctx = { state: { model: { scanner_positions_m: { "AA:BB": { x_m: 1, y_m: 2 } } } } };
  const placed = (r) => MAPS._rxPlacedInMetres(ctx, r);
  check("rx: a receiver with metres, by its source", placed({ source: "AA:BB" }), true);
  check("rx: by its id when it has no source", placed({ id: "AA:BB" }), true);
  check("rx: a receiver with none", placed({ source: "CC:DD" }), false);
  check("rx: no receiver, no model", [placed(null), MAPS._rxPlacedInMetres({ state: {} }, { source: "AA:BB" })], [false, false]);
}

console.log(JSON.stringify({ cases, failures }));
