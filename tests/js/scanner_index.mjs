// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// panel.js scannerIndex and isScannerIn give the answer that the old isScanner loop
// gave, for every object (T0389). The old loop is kept here, word for word, as the
// reference. Each object and receiver list is built from a fixed seed.
//
// usage: scanner_index.mjs <panel.js path>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";

const src = readFileSync(process.argv[2], "utf-8").replace(/\r\n/g, "\n");
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`panel.js has no ${from}`);
  return src.slice(a, b);
};
const body = cut("const _SCANNER_INDEX = new WeakMap();", "\n/**\n * Deterministic short ID");
const { scannerIndex, isScannerIn } = new Function(body + "\nreturn { scannerIndex, isScannerIn };")();

function oldIsScanner(radios, obj) {
  const addr = (obj.address || "").toUpperCase();
  const name = (obj.name || "").toUpperCase();
  const eid = (obj.entity_id || "").toUpperCase();
  for (const r of radios) {
    const rs = (r.source || "").toUpperCase();
    const rn = (r.name || "").toUpperCase();
    if (rs && (rs === addr || rs === eid || rs === name)) return true;
    if (rn && (rn === addr || rn === name)) return true;
    if (rs && Array.isArray(obj.all_addresses)) {
      for (const a of obj.all_addresses) { if (a && String(a).toUpperCase() === rs) return true; }
    }
  }
  return false;
}

let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
const pool = ["AA:BB:CC:DD:EE:01", "aa:bb:cc:dd:ee:02", "sensor.kiosk", "Kitchen Kiosk", "kitchen kiosk", "", "x", "90:AA:5A:5A:5A:0D"];
const pick = () => pool[rnd(pool.length)];
const cases = {}, failures = [];
let compared = 0, mismatches = 0;
for (let round = 0; round < 300; round++) {
  const radios = Array.from({ length: rnd(4) }, () => ({ source: pick(), name: rnd(3) ? pick() : undefined }));
  for (let i = 0; i < 20; i++) {
    const obj = { address: rnd(4) ? pick() : undefined, name: rnd(3) ? pick() : undefined,
                  entity_id: rnd(4) ? undefined : pick(), all_addresses: rnd(2) ? [pick(), pick(), ""] : undefined };
    compared++;
    if (oldIsScanner(radios, obj) !== isScannerIn(scannerIndex(radios), obj)) mismatches++;
  }
}
const ok = (name, good) => { cases[name] = good ? "ok" : "failed"; if (!good) failures.push(name); };
ok(`the new lookup agrees with the old loop on ${compared} objects`, mismatches === 0 && compared === 6000);
const radios = [{ source: "AA:BB:CC:DD:EE:01" }];
ok("one index for one receiver list", scannerIndex(radios) === scannerIndex(radios));
ok("an empty receiver list matches nothing", isScannerIn(scannerIndex([]), { address: "", name: "" }) === false);
console.log(JSON.stringify({ cases, failures, mismatches }));
