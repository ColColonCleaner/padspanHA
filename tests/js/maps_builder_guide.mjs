// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Mapping → Atlas builder's guide (views/maps.js _lightsTab), RUN: the first visit ever opens the guide by itself and
// marks it seen at once, so a page left with the guide open does not open it again on the next visit; a browser that
// has seen it gets no guide (T0389).
//
// usage: maps_builder_guide.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const VIEWS_DIR = process.argv[2];
if (!VIEWS_DIR) { console.error("usage: maps_builder_guide.mjs <views-dir>"); process.exit(2); }
install(globalThis);
const store = {};
globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; } };

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v;
    else if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  for (const c of (Array.isArray(children) ? children : [children])) {
    if (c === null || c === undefined) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}
const quiet = () => new Proxy(() => document.createElement("span"), {
  get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive || k === "toString" ? () => "" : quiet()),
  apply: () => document.createElement("span"),
});

// A new page: its own state, the browser's one localStorage.
function page() {
  const events = [];
  const state = {
    complexity: "advanced", mapsTab: "lights", settings: { tier: "pro" }, dataMode: "live", _dataModeKnown: true, view: "maps",
    maps: { list: [{ id: "m1", name: "Main floor", floor_id: "main", image: { width: 800, height: 600 }, receivers: [], room_bounds: {} }] },
    model: { floors: [{ id: "main", name: "Main", level: 0 }], map_transforms: {}, areas: [] },
  };
  const ctx = {
    state, hass: { states: {}, user: { is_admin: true } },
    helpers: new Proxy({ el, esc: (s) => String(s ?? ""), helpBtn: () => el("button", {}, "?"), roomColor: () => "#52b788",
      mapImageUrl: () => "/x.png", pill: (t) => el("span", {}, String(t ?? "")) },
      { get: (t, k) => (k in t ? t[k] : quiet()) }),
    actions: new Proxy({ renderRooms: () => {}, wsCall: async () => ({}), callWS: async () => ({}),
      telemetryEvent: (n) => events.push(n) }, { get: (t, k) => (k in t ? t[k] : quiet()) }),
    toast: () => {},
  };
  return { ctx, state, events };
}

const maps = await import(pathToFileURL(join(VIEWS_DIR, "maps.js")).href);
try {
  const first = page();
  maps.render(first.ctx); await flush();
  check("guide: the first visit opens the guide by itself", first.state._lightsTour && first.state._lightsTour.step, 1);
  check("guide: it is marked seen at once, while still open", store.padspan_ha_lights_tour_seen, "1");
  check("guide: the opening is counted once", first.events.filter(e => e === "lights_tour_opened").length, 1);
  maps.render(first.ctx); await flush();
  check("guide: a redraw on the same page does not count it again", first.events.filter(e => e === "lights_tour_opened").length, 1);
  const second = page();
  maps.render(second.ctx); await flush();
  check("guide: the next visit, after it was left open, opens no guide", second.state._lightsTour || null, null);
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
