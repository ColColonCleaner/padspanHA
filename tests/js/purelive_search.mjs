// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Pure Live's search box (views/purelive.js _buildSearchIndex and SearchBox's results), RUN: lifted from the shipped
// file. A tracked device is found by its name, its address, or any address it has used; the list shows its name, not
// the address searched for; a room is found by its name (T0389).
//
// usage: purelive_search.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";

const VIEWS = process.argv[2];
if (!VIEWS) { console.error("usage: purelive_search.mjs <views-dir>"); process.exit(2); }

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(VIEWS, "purelive.js"), "utf-8").replace(/\r\n/g, "\n");
const block = (head) => {
  const a = src.indexOf(head);
  if (a < 0) throw new Error(`purelive.js has no ${head.trim()}`);
  let depth = 0;
  for (let j = src.indexOf("{", a); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && !--depth) return src.slice(a, j + 1);
  }
  throw new Error(`unbalanced braces in ${head.trim()}`);
};

try {
  // SearchBox's results: from the query's trim to the list it hands the menu.
  const a = src.indexOf("  const q = query.trim().toLowerCase();", src.indexOf("function SearchBox("));
  const b = src.indexOf(": [];", a) + ": [];".length;
  if (a < 0 || b < a) throw new Error("SearchBox's results not found in purelive.js");
  const search = new Function("ctx", "query", `${block("function _buildSearchIndex(")}\n${src.slice(a, b)}\nreturn results;`);
  const ctx = { state: {
    model: { room_geometry_m: { Kitchen: { type: "poly", floor_id: "main", points_m: [[0, 0], [4, 0], [4, 3], [0, 3]] } } },
    live: { snapshot: { objects: { list: [
      { key: "ble:AA:BB:CC:00:00:01", address: "AA:BB:CC:00:00:01", all_addresses: ["52:A7:5A:5A:5A:09"], best_name: "Car keys", room: "Kitchen" },
      { key: "ble:AA:BB:CC:00:00:02", address: "AA:BB:CC:00:00:02", best_name: "Wallet", room: "Kitchen" },
    ] } } },
  } };
  const found = (q) => search(ctx, q).map((r) => r.label);
  check("search: a device by its name", found("car"), ["Car keys"]);
  check("search: a device by its address, shown by its name", found("aa:bb:cc:00:00:02"), ["Wallet"]);
  check("search: a device by an address it used before", found("52:a7:5a"), ["Car keys"]);
  check("search: a room by its name", found("kitch"), ["Kitchen"]);
  check("search: an empty query lists nothing", found("  "), []);
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
