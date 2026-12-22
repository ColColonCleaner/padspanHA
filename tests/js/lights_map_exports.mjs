// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The functions that views/lights_map.js exports, RUN (Projects T0389: a text check made a run, one function at a
// time).
//
// usage: lights_map_exports.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: lights_map_exports.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
const LM = await import(pathToFileURL(join(WWW, "views", "lights_map.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

// stateWordOf: one word for a device's state, which the aggregate sheet and the light index both read
// (tests/test_door_health_and_state_parity.py).
{
  const word = (l, latches = {}, inv = {}) => { const w = LM.stateWordOf(l, latches, inv); return w && [w.text, w.lit, w.sortValue]; };
  const door = { entity_id: "binary_sensor.front", isDoor: true };
  check("word: a door that is open", word({ ...door, state: "on" }), ["OPEN", true, 1]);
  check("word: a door that is closed", word({ ...door, state: "off" }), ["CLOSED", false, 0]);
  check("word: a door whose sensor reads backwards", word({ ...door, state: "off" }, {}, { "binary_sensor.front": true }), ["OPEN", true, 1]);
  check("word: a cover part-way open says how far", word({ entity_id: "cover.garage", isDoor: true, state: "open", position: 40 }), ["OPEN 40%", true, 1]);
  check("word: a door with no reading", word({ ...door, state: "unavailable" }), ["NO READING", false, -1]);
  const lock = { entity_id: "lock.front", isLock: true };
  check("word: a lock locked, unlocked, jammed",
    [word({ ...lock, state: "locked" }), word({ ...lock, state: "unlocked" }), word({ ...lock, state: "jammed" })],
    [["LOCKED", true, 1], ["UNLOCKED", false, 0], ["JAMMED", false, 0]]);
  check("word: a plain light has none", word({ entity_id: "light.a", state: "on" }), null);
}

console.log(JSON.stringify({ cases, failures }));
