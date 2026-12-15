// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// calibration.js _findBeaconAds with its per-snapshot index, _beaconAdsIndex (T0389):
// the advertisements and receivers it finds for a device, cut from the source and run.
//
// usage: beacon_ads_index.mjs <calibration.js path>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";

const src = readFileSync(process.argv[2], "utf-8").replace(/\r\n/g, "\n");
const a = src.indexOf("const _BEACON_ADS_INDEX = new WeakMap();");
const b = src.indexOf("\n}\n", src.indexOf("function _findBeaconAds(snap, deviceId) {"));
if (a < 0 || b < 0) throw new Error("calibration.js has no _beaconAdsIndex or _findBeaconAds");
const { _findBeaconAds, _beaconAdsIndex } = new Function(src.slice(a, b + 2) + "\nreturn { _findBeaconAds, _beaconAdsIndex };")();

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const snap = {
  ble: {
    radios: [{ source: "R1", name: "Kitchen", area_name: "Kitchen" }, { source: "R2", name: "Hall kiosk", area_name: "Hallway" }],
    advertisements: [
      { address: "aa:bb:cc:dd:ee:01", source: "R1", rssi: -70, age_s: 5 },
      { address: "AA:BB:CC:DD:EE:01", source: "R1", rssi: -60, age_s: 1 },
      { address: "AA:BB:CC:DD:EE:01", source: "R2", rssi: -80, age_s: 2 },
      { address: "11:22:33:44:55:66", source: "R2", rssi: -50, age_s: 1, _xref: { canonical_id: "irk:phone" } },
      { address: "77:88:99:AA:BB:CC", source: "R1", rssi: -40, age_s: 1 },
    ],
  },
  objects: { list: [
    { key: "BLE:AA:BB:CC:DD:EE:01", address: "AA:BB:CC:DD:EE:01", kind: "ble" },
    { key: "irk:phone", canonical_id: "irk:phone", address: "99:99:99:99:99:99", all_addresses: ["99:99:99:99:99:99"], kind: "private_ble" },
  ] },
};

const mac = _findBeaconAds(snap, "aa:bb:cc:dd:ee:01");
check("a MAC address finds its ads in any letter case", mac.myAds.length, 3);
check("each receiver keeps its freshest reading, with its name and area",
  mac.perRadio, { R1: { name: "Kitchen", rssi: -60, age_s: 1 }, R2: { name: "Hall kiosk · Hallway", rssi: -80, age_s: 2 } });
const phone = _findBeaconAds(snap, "irk:phone");
check("a private BLE device finds a rotated address through canonical_id", phone.myAds.map(x => x.address), ["11:22:33:44:55:66"]);
check("an unknown device finds nothing", _findBeaconAds(snap, "00:00:00:00:00:00").myAds.length, 0);
check("one index for one snapshot", _beaconAdsIndex(snap) === _beaconAdsIndex(snap), true);
check("no snapshot gives an empty answer", _findBeaconAds(null, "x"), { myAds: [], perRadio: {}, targetAddr: "" });
console.log(JSON.stringify({ cases, failures }));
