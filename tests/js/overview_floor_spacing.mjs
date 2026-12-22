// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The classic Overview's Floor spacing slider, run: a house of two floors,
// one room on each. The map is drawn, the slider is moved and its "input"
// event fires, and the deferred rebuild runs. The vertical step between the
// two floors' rooms must follow the slider. The Live Tracker draws this same
// map and this same slider while the Atlas is Overview (T0389).
//
//   fresh   a render with a wider spacing draws the floors further apart
//   slider  the slider's input event moves the floors apart in the drawn map
//   saved   the slider's value reaches ctx.state._overviewFloorGap
//   frame   after the slider, the viewBox equals a fresh render's at that spacing
//   lr      the L/R slider's input event shifts the upper floor sideways
//
// usage: overview_floor_spacing.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...], steps }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: overview_floor_spacing.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const OV = await import(pathToFileURL(join(WWW, "views", "overview.js")).href);

const failures = [];
const cases = {};
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };

function recorder(){
  const fn = () => document.createElement("span");
  return new Proxy(fn, {
    get(_t, k){ if (k === Symbol.toPrimitive || k === "toString") return () => ""; if (k === "then") return undefined; return recorder(); },
    apply(){ return fn(); },
  });
}
function el(tag, attrs = {}, children = []){
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v; else if (k === "id") n.id = v; else if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  for (const c of Array.isArray(children) ? children : [children]) {
    if (c === null || c === undefined) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}
const esc = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ── the house: one room on each of two floors ───────────────────────────────
const MODEL = {
  floors: [{ id: "main", name: "Main", level: 0 }, { id: "upper", name: "Upper", level: 1 }],
  room_geometry_m: { Down: { type: "poly", floor_id: "main", points_m: [[0, 0], [6, 0], [6, 4], [0, 4]] },
                     Up: { type: "poly", floor_id: "upper", points_m: [[0, 0], [6, 0], [6, 4], [0, 4]] } },
  room_meta: { Down: {}, Up: {} }, room_adjacency: {}, rf_barriers_m: [], light_positions_m: {}, beacon_positions_m: {},
  scanner_positions_m: {}, scanners: {}, map_transforms: {}, floor_elevations: { main: 0, upper: 3 },
};

function makeCtx(gap){
  const state = {
    view: "overview", dataMode: "live", _dataModeKnown: true, complexity: "advanced",
    timing: {}, buildId: "t", appVersion: "0.0.0-t",
    live: { snapshot: { objects: { list: [], summary: { total: 0 } }, ble: { radios: [], advertisements: [] }, rooms: [], tags: [], data_mode: "live" } },
    model: MODEL, maps: { list: [] },
    settings: { data_mode: "live", overview_2d_mode: false, hidden_map_ids: [], followed_addrs: [], overview_iso_floor_gap: gap },
    roomTagMap: {}, calibration: { points: [] }, _ctx: {},
  };
  const helpers = { el, esc, pill: (t) => el("span", {}, String(t ?? "")), HELP: {}, radioShortId: (s) => String(s || "").slice(-5),
    awayTimeoutS: () => 300, isAway: () => false, radioName: () => "", scannerStatus: () => "ok", roomColor: () => "#52b788",
    helpBtn: () => el("button", {}, "?"), scannerAddrs: () => new Set(), isScanner: () => false };
  const actions = { renderRooms: () => {}, renderNav: () => {}, callWS: async () => ({}), wsCall: async () => ({}),
    calibrationGet: async () => ({ points: [] }), followedHas: () => false, settingsSet: async () => ({}) };
  return new Proxy({
    hass: { states: {}, connection: { sendMessagePromise: async () => ({}) } }, state,
    helpers: new Proxy(helpers, { get: (t, k) => (k in t ? t[k] : recorder()) }),
    actions: new Proxy(actions, { get: (t, k) => (k in t ? t[k] : recorder()) }),
    toast: () => {},
  }, { get: (t, k) => (k in t ? t[k] : recorder()) });
}

// The first corner's screen y of a room's floor polygon in an svg string.
const roomY = (svg, room) => {
  const m = new RegExp(`<g [^>]*data-room="${room}"[^>]*><polygon points="([^"]+)"`).exec(svg || "");
  if (!m) return null;
  const p = m[1].trim().split(/\s+/)[0].split(",").map(Number);
  return p[1];
};
// The vertical step from the lower floor's room to the upper floor's room, in screen units.
const step = (svg) => { const d = roomY(svg, "Down"), u = roomY(svg, "Up"); return d === null || u === null ? null : d - u; };
// The horizontal shift from the lower floor's room to the upper floor's room, in screen units.
const roomX = (svg, room) => {
  const m = new RegExp(`<g [^>]*data-room="${room}"[^>]*><polygon points="([^"]+)"`).exec(svg || "");
  return m ? m[1].trim().split(/\s+/)[0].split(",").map(Number)[0] : null;
};
const shift = (svg) => { const d = roomX(svg, "Down"), u = roomX(svg, "Up"); return d === null || u === null ? null : u - d; };
// The svg's viewBox.
const box = (svg) => { const m = /<svg [^>]*viewBox="([^"]+)"/.exec(svg || ""); return m ? m[1] : null; };
const fire = (n, value) => { n.value = value; n.dispatchEvent({ type: "input", target: n, stopPropagation() {}, preventDefault() {} }); };

// Render the classic Overview, and return the nodes it made and the map's newest svg.
async function draw(gap){
  const made = [];
  const realCreate = document.createElement;
  document.createElement = (t) => { const n = realCreate(t); made.push(n); return n; };
  const ctx = makeCtx(gap);
  try { OV.render(ctx); await flush(); }
  finally { document.createElement = realCreate; }
  const svgOf = () => made.map(n => n.innerHTML || "").filter(h => h.includes("<svg") && h.includes('data-room="Up"')).pop() || "";
  return { ctx, made, svgOf };
}

const steps = {};
try {
  const narrow = await draw(100), wide = await draw(300);
  steps.fresh100 = step(narrow.svgOf());
  steps.fresh300 = step(wide.svgOf());
  steps.freshBox300 = box(wide.svgOf());
  check("fresh: a render with a wider spacing draws the floors further apart",
        steps.fresh100 !== null && steps.fresh300 !== null && steps.fresh300 > steps.fresh100, steps);

  // The slider: the range input from 60 to 420 that Overview builds (the Atlas fit's spacings, atlas_fit.js).
  const run = await draw(100);
  const slider = run.made.find(n => n.localName === "input" && n.type === "range" && String(n.min) === "60" && String(n.max) === "420");
  steps.before = step(run.svgOf());
  if (!slider) {
    check("slider: the input event moves the floors apart", false, "no Floor spacing slider was drawn");
  } else {
    fire(slider, "300");
    await flush();
    // The map's own container holds the rebuilt svg.
    steps.after = step(run.svgOf());
    steps.boxAfter = box(run.svgOf());
    check("saved: the slider's value reaches the shared state", run.ctx.state._overviewFloorGap === 300, run.ctx.state._overviewFloorGap);
    check("slider: the input event moves the floors apart",
          steps.before !== null && steps.after !== null && steps.after > steps.before, steps);
    check("frame: after the slider, the map's frame equals a fresh render's frame at that spacing",
          steps.freshBox300 !== null && steps.boxAfter === steps.freshBox300, steps);
  }

  // The L/R slider: the range input from -520 to 520.
  const lrRun = await draw(150);
  const lr = lrRun.made.find(n => n.localName === "input" && n.type === "range" && String(n.min) === "-520" && String(n.max) === "520");
  steps.shiftBefore = shift(lrRun.svgOf());
  if (!lr) {
    check("lr: the input event shifts the upper floor sideways", false, "no L/R slider was drawn");
  } else {
    fire(lr, "100");
    await flush();
    steps.shiftAfter = shift(lrRun.svgOf());
    check("lr: the input event shifts the upper floor sideways",
          steps.shiftBefore !== null && steps.shiftAfter !== null && steps.shiftAfter > steps.shiftBefore, steps);
  }
} catch (e) {
  failures.push({ name: "render", detail: String(e && e.stack || e).slice(0, 900) });
}

console.log(JSON.stringify({ cases, failures, steps }));
