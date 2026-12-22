// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// A device's one name from its key (panel.js _nameOf and _liveObjectFor, T0389 A298): the snapshot sets each receiver's
// own iBeacon aside in objects.receiver_beacons, so the index over the live objects holds them too. Without them, the
// name came from the stored generic name `iBeacon fde3b150`, and every receiver's beacon read as the same device on the
// pages that show a point or a beacon by its key (Calibration's matrix and its list of points).
//
// usage: panel_live_object.mjs <www/padspan-ha dir>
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

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
const method = (name) => {
  const a = src.indexOf(`\n  ${name}(`);
  const b = src.indexOf("\n  }\n", a);
  if (a < 0 || b < 0) throw new Error(`panel.js has no ${name}`);
  return src.slice(a, b + 4);
};
const body = method("_nameOf") + method("_liveObjectFor");

const DEVICE_NAME = { pickName: (o, fallback) => o.user_label || o.name || fallback };
const Panel = new Function("DEVICE_NAME", `return class { ${body} };`)(DEVICE_NAME);

const UUID = "ibeacon:5e5e5e5e-0000-4000-8000-000000000001";
const panel = (objects) => {
  const p = new Panel();
  p.state = { live: { snapshot: { objects } } };
  p._askNames = () => { p.asked = true; };
  return p;
};
const beacon = (minor, receiver) => ({
  key: `${UUID}:256:${minor}`, kind: "ibeacon", name: `${receiver}'s own beacon`,
  receiver_beacon_of: { source: `5A:5A:5A:00:00:0${minor}`, name: receiver },
});
const tag = { key: "5A:5A:5A:00:00:99", address: "5A:5A:5A:00:00:99", name: "Sample Tag" };

const rb = [beacon(1, "Sample Receiver One"), beacon(2, "Sample Receiver Two")];
let p = panel({ list: [tag], receiver_beacons: rb });
check("a receiver's own beacon is named after its receiver", p._nameOf(rb[0].key, "[auto]"), "Sample Receiver One's own beacon");
check("two receivers' beacons of one UUID read as two devices", [p._nameOf(rb[0].key, ""), p._nameOf(rb[1].key, "")],
  ["Sample Receiver One's own beacon", "Sample Receiver Two's own beacon"]);
check("the key matches without regard to case", p._nameOf(rb[1].key.toUpperCase(), ""), "Sample Receiver Two's own beacon");
check("a name that is found asks the server for nothing", p.asked, undefined);
check("a device in the list is still found", p._nameOf(tag.key, ""), "Sample Tag");

p = panel({ list: [tag] });
check("with no receiver beacons set aside, the lookup still works", p._nameOf(tag.key, ""), "Sample Tag");
p = panel({ list: [tag], receiver_beacons: null });
check("a snapshot with no receiver_beacons list is no error", p._nameOf(tag.key, ""), "Sample Tag");

p = panel({ list: [tag], receiver_beacons: [beacon(1, "Sample Receiver One")] });
check("the index starts with one beacon", p._nameOf(rb[0].key, ""), "Sample Receiver One's own beacon");
p.state.live.snapshot.objects = { list: [tag], receiver_beacons: [beacon(1, "Sample Receiver Renamed")] };
check("a new snapshot gives the new name", p._nameOf(rb[0].key, ""), "Sample Receiver Renamed's own beacon");

console.log(JSON.stringify({ cases, failures }));
