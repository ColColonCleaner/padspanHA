// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The functions that views/stack_transform.js exports, RUN (Projects T0389: a text check made a run).
//
// usage: stack_transform_exports.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: stack_transform_exports.mjs <www/padspan-ha dir>"); process.exit(2); }
const ST = await import(pathToFileURL(join(WWW, "views", "stack_transform.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

// fabricWorldScanners: the receivers in stack-world units, from the stored world gauge and never from a photo
// (tests/test_no_photo_coords_in_radio_map.py).
{
  const pos = { "AA:01": { x_m: 4, y_m: 6, floor_id: "up", z_m: 1.5 }, "AA:02": { x_m: 2, y_m: 2 }, "AA:03": { x_m: null, y_m: 1 } };
  const base = { scanner_positions_m: pos, floors: [{ id: "up", level: 1 }, { id: "main", level: 0 }], floor_elevations: { up: 2.8 } };
  check("scan: no receivers gives null", ST.fabricWorldScanners({ ...base, scanner_positions_m: {}, world_gauge: { m_per_unit: 2 } }), null);
  check("scan: no world gauge gives null, never a guessed scale", ST.fabricWorldScanners(base), null);
  check("scan: a gauge that is no number gives null", ST.fabricWorldScanners({ ...base, world_gauge: { m_per_unit: [2] } }), null);
  const got = ST.fabricWorldScanners({ ...base, world_gauge: { m_per_unit: 2 } });
  check("scan: metres become world units through the gauge, with the gauge returned",
    [got.m_per_unit, got.scanners.map(s => [s.source, s.wx, s.wy])], [2, [["AA:01", 2, 3], ["AA:02", 1, 1]]]);
  check("scan: each receiver carries its height and its floor's base",
    got.scanners.map(s => [s.floor_id, s.level, s.z_m, s.abs_z]), [["up", 1, 1.5, 4.3], ["main", 0, 2.4, 2.4]]);
}

console.log(JSON.stringify({ cases, failures }));
