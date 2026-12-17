// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Pure Live's map and its receiver counts (views/purelive.js IsoMap, Scanners, RadioStrip), RUN (T0389):
//   map     the classic Overview's map (overview.js renderClassic), not ov.render, which gives the Atlas with
//           "Overview shows the Atlas" on; an older overview with render alone still gives its map
//   counts  each receiver's count, its tooltip and its strip line read heardCount: a Home Assistant Bluetooth
//           proxy (no device_count) shows the addresses it heard in the last 60 s, a scanner its device_count
//
// usage: purelive_map_counts.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: purelive_map_counts.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
globalThis.performance = { ...(globalThis.performance || {}), now: () => 0 };

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const any = (path) => new Proxy(() => document.createElement("span"), {
  get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : any(`${path}.${String(k)}`)),
});
const all = (n, out = []) => { for (const c of n.children || []) { out.push(c); all(c, out); } return out; };
const section = (mark, withMap) => {
  const s = document.createElement("section");
  if (withMap) {
    const m = document.createElement("div");
    m.setAttribute("data-padspan-map", "");
    m.setAttribute("data-from", mark);
    s.appendChild(m);
  }
  return s;
};
const RADIOS = [{ source: "proxy-kitchen", area: "Kitchen" }, { source: "esp-hall", area: "Hall", device_count: 7 }];
const ADS = [
  { source: "proxy-kitchen", address: "aa:bb:cc:00:00:01", age_s: 5 },
  { source: "proxy-kitchen", address: "AA:BB:CC:00:00:01", age_s: 9 },   // the same address: counted once
  { source: "proxy-kitchen", address: "aa:bb:cc:00:00:02", age_s: 30 },
  { source: "proxy-kitchen", address: "aa:bb:cc:00:00:03", age_s: 300 }, // heard too long ago
];

async function mount(PL, overview) {
  window.__PADSPAN_VIEWS = { overview };
  const state = { view: "purelive", dataMode: "live", _dataModeKnown: true, settings: {}, roomTagMap: {},
    live: { snapshot: { objects: { list: [] }, ble: { radios: RADIOS, advertisements: ADS } } },
    model: { floors: [], areas: [], room_geometry_m: { n: Math.random() } }, maps: { list: [] } };
  const ctx = {
    hass: { states: {}, user: { is_admin: true } }, state,
    helpers: new Proxy({ radioShortId: (s) => s.slice(0, 5) }, { get: (t, k) => (k in t ? t[k] : any(`helpers.${String(k)}`)) }),
    actions: new Proxy({}, { get: (t, k) => (k in t ? t[k] : any(`actions.${String(k)}`)) }),
    toast() {},
  };
  document.body.replaceChildren();
  const box = PL.render(ctx);
  document.body.appendChild(box);
  await flush(20);
  return box;
}
const mapFrom = (box) => (all(box).find(n => n.getAttribute && n.getAttribute("data-padspan-map") !== null) || { getAttribute: () => null }).getAttribute("data-from");

try {
  const PL = await import(pathToFileURL(resolve(WWW, "views", "purelive.js")).href);
  const calls = [];
  let box = await mount(PL, {
    render: () => { calls.push("render"); return section("atlas", false); },
    renderClassic: () => { calls.push("renderClassic"); return section("classic", true); },
  });
  check("map: the classic Overview's map, with the Atlas on Overview", [mapFrom(box), calls], ["classic", ["renderClassic"]]);
  box = await mount(PL, { render: () => section("render", true) });
  check("map: an overview with render alone gives its map", mapFrom(box), "render");

  const cnt = all(box).filter(n => n.className === "pl-scanner-cnt").map(n => n.textContent);
  check("counts: each receiver's count", cnt, ["2", "7"]);
  const titles = all(box).filter(n => n.className === "pl-scanner").map(n => String(n.getAttribute("title") || "").split("\n")[2]);
  check("counts: each receiver's tooltip", titles, ["2 devices", "7 devices"]);
  // The strip is one of the info panels, hidden until the ℹ button shows them.
  // Preact's event proxy reads its handlers from the element it is bound to, so each listener runs with it as this.
  // The shim's elements have no onclick property, so Preact keeps the event's name as written: "Click".
  const info = all(box).find(n => n.localName === "button" && n.className === "pl-info-toggle");
  const L = (info && info._listeners) || {};
  for (const type of ["click", "Click"]) for (const f of (L[type] || []).slice()) f.call(info, { type, target: info, currentTarget: info, stopPropagation() {}, preventDefault() {} });
  await flush(20);
  const strip = all(box).filter(n => n.localName === "span" && /^\d+ dev$/.test(n.textContent || "")).map(n => n.textContent);
  check("counts: the strip under the map", [!!info, strip], [true, ["2 dev", "7 dev"]]);} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
