// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Mapping → Atlas builder keeps its map card across a full draw of Mapping, as the sidebar Atlas keeps its own
// (host.keepCard, views/lights_map.js buildLightsMapCard; Projects T0389 A182 step 2). A card built from the same
// settings and the same model stays on the page and draws its devices again in place; a change to what the card is
// built from (a filter, a tool) builds a new one, as before.
//
// usage: atlas_keep_builder.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: atlas_keep_builder.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
{
  // As tests/js/beacon_tune_lists.mjs: isConnected follows the parents up to the document.
  const proto = Object.getPrototypeOf(document.createElement("div"));
  Object.defineProperty(proto, "isConnected", { configurable: true, get() {
    for (let n = this; n; n = n.parentNode) {
      const p = n.parentNode;
      if (!p) return n === document;
      if (!p.children.includes(n)) return false;
    }
    return false;
  } });
  proto.getRootNode = function () { let n = this; while (n.parentNode) n = n.parentNode; return n; };
}
const MAPS = await import(pathToFileURL(join(WWW, "views", "maps.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => (globalThis._realSetTimeout || setTimeout)(r, ms));
const settle = async () => { for (let i = 0; i < 8; i++) await sleep(0); };
const clone = (x) => JSON.parse(JSON.stringify(x));

const rect = (floor_id, x0, y0, x1, y1) => ({ type: "poly", floor_id, points_m: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const MODEL = {
  floors: [{ id: "main", name: "Main", level: 0, floor_to_floor_m: 2.8 }], areas: [],
  room_geometry_m: { Kitchen: rect("main", 0, 0, 5, 4), Hall: rect("main", 5.1, 0, 10, 4) },
  light_positions_m: {
    "light.island": { x_m: 3, y_m: 2, floor_id: "main", color: "#fbbf24", shape: "hex", rotation: 0, width_cm: 0, height_cm: 0, margin_cm: 15 },
    "light.hall": { x_m: 7, y_m: 2, floor_id: "main", color: "#fbbf24", shape: "hex", rotation: 0, width_cm: 0, height_cm: 0, margin_cm: 15 },
  },
  rf_barriers_m: [], scanner_positions_m: {}, beacon_positions_m: {}, map_transforms: {},
};
const S = (eid, state, name) => ({ entity_id: eid, state, attributes: { friendly_name: name }, last_changed: "2026-10-05T10:00:00Z" });

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v;
    else if (k === "id") n.id = v;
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

let root = null;
const ctx = {
  hass: { states: { "light.island": S("light.island", "on", "Island"), "light.hall": S("light.hall", "off", "Hall") },
    user: { is_admin: true }, callWS: async () => [], connection: { sendMessagePromise: async () => ({}) } },
  state: { mapsTab: "lights", maps: { list: [] }, model: clone(MODEL), settings: { light_shapes: {}, tier: "pro" },
    dataMode: "live", _modelLoaded: false },
  helpers: new Proxy({ el, esc: (s) => String(s), pill: (t) => el("span", {}, String(t)), HELP: {} },
    { get: (t, k) => (k in t ? t[k] : () => el("span")) }),
  actions: new Proxy({ renderRooms: () => draw(), wsCall: async () => ({ ok: true }), modelRefresh: async () => {},
    mapsRefreshQuiet: async () => {}, settingsSet: async () => ({}), telemetryEvent: () => {} },
    { get: (t, k) => (k in t ? t[k] : () => {}) }),
  toast: () => {},
};
function draw() { root = MAPS.render(ctx); document.body.replaceChildren(root); }
// The map card (buildLightsMapCard's lv-atlascard): the builder's page holds another card with lv-mapcard.
const card = () => root.querySelector(".lv-atlascard");

draw(); await settle(); await sleep(20); await settle();
draw(); await settle();
const first = card();
check("the page draws a map card", !!first, true);
draw(); await settle();
check("a full draw of Mapping with nothing changed keeps the same map card", card() === first, true);
ctx.hass.states = { ...ctx.hass.states, "light.hall": S("light.hall", "on", "Hall") };
draw(); await settle();
// The shim keeps innerHTML as a string: the drawing is the stage's <svg> text.
const drawn = () => card()._all().some(n => typeof n.innerHTML === "string" && n.innerHTML.includes("<svg"));
check("a light's new state keeps the card, and its drawing is drawn again in it", [card() === first, drawn()], [true, true]);
const mapState = ctx.state.maps;
mapState._lightsClass = "light";
draw(); await settle();
check("a new filter builds a new card", card() !== first && !!card(), true);
const second = card();
mapState._lightsDraftM = { "light.hall": { x_m: 7.5, y_m: 2, floor_id: "main" } };
draw(); await settle();
check("an unsaved placement still draws the page", !!card(), true);

console.log(JSON.stringify({ cases, failures }));
