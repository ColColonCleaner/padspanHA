// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Monitor's two receiver tables (views/monitor.js), run for real under the DOM shim, on one builder over the shared
// sortable table (views/data_table.js, T0389):
//   now      Diagnostics' Per-Receiver Breakdown: every receiver, the most devices first, a header click sorts in place,
//            a receiver with no reading sorts last, each row keeps data-src and data-table "now", a row click opens it
//   totals   Insights' Signal Quality: only the receivers that hear an advertisement, data-table "totals"
//
// usage: monitor_tables.mjs <views dir>
// prints one JSON line: { name: {ok, detail} }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const VIEWS_DIR = process.argv[2];
install(globalThis);

const results = {};
const check = (name, ok, detail) => { results[name] = { ok: !!ok, detail: ok ? undefined : detail }; };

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

function find(node, pred) {
  if (pred(node)) return node;
  for (const c of node.childNodes || []) { const hit = find(c, pred); if (hit) return hit; }
  return null;
}
function findAll(node, pred, out = []) {
  if (pred(node)) out.push(node);
  for (const c of node.childNodes || []) findAll(c, pred, out);
  return out;
}
const tableOf = (root, id) => find(root, (n) => n.tagName === "TABLE" && n.getAttribute && n.getAttribute("data-table-id") === id);
const head = (table, key) => find(table, (n) => n.getAttribute && n.getAttribute("data-sort-key") === key);
const rows = (table) => findAll(table, (n) => n.tagName === "TR" && n.getAttribute && n.getAttribute("data-src"));
const order = (table) => rows(table).map((tr) => tr.getAttribute("data-src"));

// AA:01 hears 3 advertisements and is the strongest for two devices (-55, -65: -60 on average). AA:02 hears 2 and is
// the strongest for one (-72). AA:03 hears none.
const RADIOS = () => [
  { source: "AA:01", name: "zeta-esp", area_name: "Kitchen" },
  { source: "AA:02", name: "alpha-esp", area_name: "Den" },
  { source: "AA:03", name: "mid-esp", area_name: "Attic" },
];
const ADS = () => [
  { address: "D1", source: "AA:01", rssi: -55, age_s: 2 },
  { address: "D1", source: "AA:02", rssi: -80, age_s: 2 },
  { address: "D2", source: "AA:01", rssi: -65, age_s: 2 },
  { address: "D3", source: "AA:02", rssi: -72, age_s: 2 },
  { address: "D3", source: "AA:01", rssi: -90, age_s: 2 },
];

function makeCtx(over = {}) {
  const calls = [];
  const state = {
    view: "monitor", dataMode: "live", _dataModeKnown: true, complexity: "advanced", timing: {}, wsCounts: {},
    settings: { data_mode: "live", followed_addrs: [], hidden_map_ids: [] },
    model: { floors: [], areas: [], room_geometry_m: {}, map_transforms: {} },
    maps: { list: [] }, roomTagMap: {},
    live: { snapshot: {
      rooms: [], rooms_discovered: [], tags: [], radios: RADIOS(),
      objects: { list: [], summary: { total: 0, ble: 0, identified: 0, unidentified: 0 } },
      ble: { radios: RADIOS(), advertisements: ADS() },
      data_mode: "live",
    } },
    ...over,
  };
  const actions = new Proxy({ wsCall: async () => ({}), followedHas: () => false, callWS: async () => ({}) },
    { get: (t, k) => (k in t ? t[k] : (...a) => { calls.push([String(k), a.map((x) => (x && x.source) || x)]); }) });
  const helpers = new Proxy({
    el, esc: (s) => String(s ?? ""), pill: (t) => el("span", {}, String(t ?? "")), helpBtn: () => el("button", {}, "?"),
    radioShortId: (s) => String(s || "").slice(-2), radioName: () => "", roomColor: () => "#52b788",
    nameOf: undefined,
  }, { get: (t, k) => (k in t ? t[k] : quiet()) });
  return { state, calls, hass: { states: {}, user: { is_admin: true } }, helpers, actions, toast: () => {} };
}

const DT = await import(pathToFileURL(join(VIEWS_DIR, "data_table.js")).href);
const M = await import(pathToFileURL(join(VIEWS_DIR, "monitor.js")).href);

// ── Diagnostics: Per-Receiver Breakdown ──
{
  DT.resetSorts();
  const ctx = makeCtx();
  const root = M.render(ctx);
  const tbl = tableOf(root, "monitor-receivers");
  check("now: the shared table", !!tbl, (root.textContent || "").slice(0, 300));
  if (tbl) {
    check("now: every receiver, the most devices first", JSON.stringify(order(tbl)) === JSON.stringify(["AA:01", "AA:02", "AA:03"]), order(tbl));
    check("now: each row keeps data-table now", rows(tbl).every((tr) => tr.getAttribute("data-table") === "now"));
    check("now: the best-RSSI and grade cells", /-60\s*Excellent/.test(rows(tbl)[0].textContent) || /-60Excellent/.test(rows(tbl)[0].textContent), rows(tbl)[0].textContent);
    head(tbl, "scanner").click();
    check("now: Scanner sorts by name", JSON.stringify(order(tbl)) === JSON.stringify(["AA:02", "AA:03", "AA:01"]), order(tbl));
    head(tbl, "rssi").click();
    head(tbl, "rssi").click();
    check("now: Best-RSSI turned round, no reading last", JSON.stringify(order(tbl)) === JSON.stringify(["AA:02", "AA:01", "AA:03"]), order(tbl));
    rows(tbl)[1].click();
    check("now: a row click opens its receiver", JSON.stringify(ctx.calls.filter((c) => c[0] === "showScannerDetail")) === JSON.stringify([["showScannerDetail", ["AA:01"]]]), ctx.calls);
    const again = tableOf(M.render(ctx), "monitor-receivers");
    check("now: the order stays for the next draw", again && JSON.stringify(order(again)) === JSON.stringify(["AA:02", "AA:01", "AA:03"]), again && order(again));
  }
}

// ── Insights: Signal Quality ──
{
  DT.resetSorts();
  const ctx = makeCtx({ _monitorTab: "insights" });
  const root = M.render(ctx);
  const tbl = tableOf(root, "monitor-signal");
  check("totals: the shared table", !!tbl, (root.textContent || "").slice(0, 300));
  if (tbl) {
    check("totals: only the receivers that hear, the most first", JSON.stringify(order(tbl)) === JSON.stringify(["AA:01", "AA:02"]), order(tbl));
    check("totals: each row keeps data-table totals", rows(tbl).every((tr) => tr.getAttribute("data-table") === "totals"));
  }
  check("no hand-built table is left", findAll(root, (n) => n.tagName === "TABLE").every((t) => t.getAttribute("data-table-id")));
}

console.log(JSON.stringify(results));
