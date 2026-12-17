// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The Forensics page's two tables (views/forensics.js), run for real under the DOM shim, on the shared sortable table
// (views/data_table.js, T0389):
//   recorded  the most time in the window first, as the server sends it; a header click sorts in place; a missing
//             peak signal sorts last; the order stays for the next draw; "Hide my labelled devices" still filters
//   possible  the newest last-seen first, as the server sends it; a header click sorts
//
// usage: forensics_tables.mjs <views dir>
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
// Each body row as the address in its first cell.
const order = (table) => findAll(find(table, (n) => n.tagName === "TBODY"), (n) => n.tagName === "TR")
  .map((tr) => (tr.textContent || "").match(/[0-9A-F]{2}(?::[0-9A-F]{2}){5}/)?.[0] || "?");

const A = "AA:00:00:00:00:01", B = "AA:00:00:00:00:02", C = "AA:00:00:00:00:03";
const P1 = "BB:00:00:00:00:01", P2 = "BB:00:00:00:00:02", P3 = "BB:00:00:00:00:03";
const RESULTS = {
  recording_oldest_ts: 1000,
  recorded: [
    { address: A, name: "Alpha", dwell_s: 3600, max_rssi: -70, sources: ["s1"], sessions: [{ start: 2000, end: 5600, rssi: -70 }], session_count: 1 },
    { address: B, name: "Bravo", user_label: "My earbuds", dwell_s: 600, max_rssi: -50, sources: ["s1", "s2"], sessions: [{ start: 2000, end: 2600, rssi: -50 }], session_count: 3 },
    { address: C, name: "Charlie", dwell_s: 60, max_rssi: -127, sources: [], sessions: [{ start: 3000, end: 3060, rssi: -127 }], session_count: 1 },
  ],
  possible: [
    { address: P1, name: "Papa", kind: "tag", first_seen: 500, last_seen: 9000 },
    { address: P2, name: "Quebec", kind: "phone", first_seen: 900, last_seen: 8000 },
    { address: P3, name: "Romeo", kind: "tag", first_seen: 100, last_seen: 7000 },
  ],
};

function makeCtx() {
  return {
    state: { dataMode: "live", _forensicsFrom: 900, _forensicsTo: 9999, _forensicsResults: RESULTS },
    helpers: { el, helpBtn: () => el("span"), errorText: (e) => String(e) },
    actions: { renderRooms: () => {}, wsCall: async () => RESULTS },
    toast: () => {},
  };
}

const DT = await import(pathToFileURL(join(VIEWS_DIR, "data_table.js")).href);
const F = await import(pathToFileURL(join(VIEWS_DIR, "forensics.js")).href);

{
  DT.resetSorts();
  const ctx = makeCtx();
  let root = F.render(ctx);
  const rec = tableOf(root, "forensics-recorded");
  check("recorded: the shared table", !!rec);
  check("no hand-built table is left", findAll(root, (n) => n.tagName === "TABLE").every((t) => t.getAttribute("data-table-id")));
  if (rec) {
    check("recorded: the most time first", JSON.stringify(order(rec)) === JSON.stringify([A, B, C]), order(rec));
    head(rec, "dwell").click();
    check("recorded: Dwell clicked turns round", JSON.stringify(order(rec)) === JSON.stringify([C, B, A]), order(rec));
    head(rec, "rssi").click();
    check("recorded: Peak signal, the strongest first, none last", JSON.stringify(order(rec)) === JSON.stringify([B, A, C]), order(rec));
    head(rec, "device").click();
    check("recorded: Device sorts by the name shown", JSON.stringify(order(rec)) === JSON.stringify([A, C, B]), order(rec));
    root = F.render(ctx);
    const again = tableOf(root, "forensics-recorded");
    check("recorded: the order stays for the next draw", again && JSON.stringify(order(again)) === JSON.stringify([A, C, B]), again && order(again));
  }
  const pos = tableOf(root, "forensics-possible");
  check("possible: the shared table", !!pos);
  if (pos) {
    check("possible: the newest last-seen first", JSON.stringify(order(pos)) === JSON.stringify([P1, P2, P3]), order(pos));
    head(pos, "first").click();
    check("possible: First seen, the newest first", JSON.stringify(order(pos)) === JSON.stringify([P2, P1, P3]), order(pos));
    head(pos, "kind").click();
    check("possible: Kind sorts by name, equal kinds in the earlier order", JSON.stringify(order(pos)) === JSON.stringify([P2, P1, P3]), order(pos));
  }
  ctx.state._forensicsHideKnown = true;
  const hidden = tableOf(F.render(ctx), "forensics-recorded");
  check("hide labelled: still filters", hidden && !order(hidden).includes(B) && order(hidden).length === 2, hidden && order(hidden));
}

{
  // The true total (T0389): only the last sessions ship; session_count is the count. A device with 4 shipped and 12
  // in the window says "+8 more" in the table and 8 earlier sessions in the CSV export.
  DT.resetSorts();
  const D = "AA:00:00:00:00:0D";
  const busy = { address: D, name: "Delta", dwell_s: 30, max_rssi: -60, sources: ["s1"], session_count: 12,
    sessions: [1, 2, 3, 4].map((i) => ({ start: 3000 + i * 100, end: 3050 + i * 100, rssi: -60 })) };
  const ctx = makeCtx();
  ctx.state._forensicsResults = { ...RESULTS, recorded: [busy] };
  const rec = tableOf(F.render(ctx), "forensics-recorded");
  const words = rec ? (rec.textContent || "") : "";
  const csv = F.csvLines([busy], []).join("\n");
  check("total: the table counts every session in the window, not only those shipped", /\(\+8 more\)/.test(words), words.slice(0, 300));
  check("total: the CSV says how many earlier sessions it leaves out", csv.includes("8 earlier session(s) in this window not included"), csv);
}

console.log(JSON.stringify(results));
