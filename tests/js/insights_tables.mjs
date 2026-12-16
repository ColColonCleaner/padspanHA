// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The Insights page's two tables (views/insights.js), run for real under the DOM shim, on the shared sortable table
// (views/data_table.js, T0389):
//   dwell   Time in Room: one row per object, day and room; by object, then day, then the most time, before a click;
//           a header click sorts in place, and the order stays for the next draw
//   peaks   Peak Concurrent Occupancy: one row per day and room, the most objects first; a header click sorts
//   empty   no dwell rows and no occupancy rows: the cards say so, with no table
//
// usage: insights_tables.mjs <views dir>
// prints one JSON line: { name: {ok, detail} }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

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
const textOf = (n) => (n.textContent || "").trim();
const tableOf = (root, id) => find(root, (n) => n.tagName === "TABLE" && n.getAttribute && n.getAttribute("data-table-id") === id);
const head = (table, key) => find(table, (n) => n.getAttribute && n.getAttribute("data-sort-key") === key);
// Each body row as its cells' words, joined by "|".
const rowsOf = (table) => findAll(find(table, (n) => n.tagName === "TBODY"), (n) => n.tagName === "TR")
  .map((tr) => findAll(tr, (n) => n.tagName === "TD").map(textOf).join("|"));
const settle = async () => { await flush(); for (let i = 0; i < 5; i++) await new Promise(r => globalThis._realSetTimeout(r, 0)); };

const DATA = {
  days: ["2026-12-14", "2026-12-15"],
  objects: { o1: "Phone", o2: "Watch" },
  dwell: {
    o2: { "2026-12-14": { Kitchen: 600, Den: 1200 } },
    o1: { "2026-12-15": { Kitchen: 300 }, "2026-12-14": { Garage: 60 } },
  },
  entries: { o1: { "2026-12-14": { Garage: 2 } }, o2: { "2026-12-14": { Kitchen: 3, Den: 1 } } },
  occupancy: {
    "2026-12-14": { "9": { Kitchen: 2, Den: 1 }, "14": { Kitchen: 1, Den: 3 } },
    "2026-12-15": { "20": { Kitchen: 1 } },
  },
};

function makeCtx(reply) {
  return {
    state: { dataMode: "live" },
    helpers: { el, helpBtn: () => el("span") },
    actions: { wsCall: async () => reply },
  };
}

const DT = await import(pathToFileURL(join(VIEWS_DIR, "data_table.js")).href);
const I = await import(pathToFileURL(join(VIEWS_DIR, "insights.js")).href);

// ── Time in Room ──
{
  DT.resetSorts();
  const ctx = makeCtx(DATA);
  let root = I.render(ctx);
  await settle();
  const dwell = tableOf(root, "insights-dwell");
  check("dwell: the shared table", !!dwell, root && textOf(root));
  if (dwell) {
    const want = [
      "Phone|2026-12-14|Garage|1m|2",
      "Phone|2026-12-15|Kitchen|5m|0",
      "Watch|2026-12-14|Den|20m|1",
      "Watch|2026-12-14|Kitchen|10m|3",
    ];
    check("dwell: by object, then day, then the most time", JSON.stringify(rowsOf(dwell)) === JSON.stringify(want), rowsOf(dwell));
    head(dwell, "time").click();
    check("dwell: Time sorts the most first", rowsOf(dwell)[0].startsWith("Watch|2026-12-14|Den|20m"), rowsOf(dwell));
    head(dwell, "time").click();
    check("dwell: a second click reverses", rowsOf(dwell)[0].startsWith("Phone|2026-12-14|Garage|1m"), rowsOf(dwell));
    head(dwell, "room").click();
    check("dwell: Room sorts by name", JSON.stringify(rowsOf(dwell).map(r => r.split("|")[2])) === JSON.stringify(["Den", "Garage", "Kitchen", "Kitchen"]), rowsOf(dwell));
    root = I.render(ctx);
    await settle();
    const again = tableOf(root, "insights-dwell");
    check("dwell: the order stays for the next draw", again && rowsOf(again)[0].startsWith("Watch|2026-12-14|Den"), again && rowsOf(again));
  }

  // ── Peak Concurrent Occupancy ──
  const peaks = tableOf(root, "insights-peaks");
  check("peaks: the shared table", !!peaks, root && textOf(root));
  if (peaks) {
    const want = ["2026-12-14|Den|14:00|3", "2026-12-14|Kitchen|9:00|2", "2026-12-15|Kitchen|20:00|1"];
    check("peaks: the most objects first", JSON.stringify(rowsOf(peaks)) === JSON.stringify(want), rowsOf(peaks));
    head(peaks, "hour").click();
    check("peaks: Peak Hour sorts by the hour as a number", JSON.stringify(rowsOf(peaks).map(r => r.split("|")[2])) === JSON.stringify(["9:00", "14:00", "20:00"]), rowsOf(peaks));
  }
}

// ── empty ──
{
  DT.resetSorts();
  const ctx = makeCtx({ days: ["2026-12-14"], objects: {}, dwell: {}, entries: {}, occupancy: {} });
  ctx.state.dataMode = "sample";      // a new data mode drops the cached reply, so this one loads
  const root = I.render(ctx);
  await settle();
  check("empty: no table", !find(root, (n) => n.tagName === "TABLE"), textOf(root));
  check("empty: the cards say so", /No dwell time recorded yet\./.test(textOf(root)) && /No occupancy data yet\./.test(textOf(root)), textOf(root));
}

console.log(JSON.stringify(results));
