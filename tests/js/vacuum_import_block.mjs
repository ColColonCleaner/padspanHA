// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The "Import from a robot vacuum" block (views/vacuum_import.js vacuumImportBlock), RUN: a first draw is closed (its
// row only) and reads nothing from the backend; a press opens it and reads the robot's status; a second press closes
// it again with no read (Projects T0389).
//
// usage: vacuum_import_block.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: vacuum_import_block.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
const store = {};
globalThis.localStorage = { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; } };
globalThis.fetch = async (url) => {
  const key = new URL(String(url)).pathname.split("/i18n/")[1];
  try { return { ok: true, json: async () => JSON.parse(readFileSync(join(WWW, "i18n", key), "utf-8")) }; }
  catch (_) { return { ok: false, json: async () => ({}) }; }
};

const failures = [];
const cases = {};
const check = (name, ok, detail) => { if (cases[name] !== false) cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const tryCase = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, String(e && e.stack || e)); } };

const VI = await import(pathToFileURL(join(WWW, "views", "vacuum_import.js")).href);
const tick = () => new Promise(r => globalThis._realSetTimeout(r, 0));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const all = (n, out = []) => { for (const c of n.children || []) { out.push(c); all(c, out); } return out; };
const press = async (b) => { for (const f of (b._listeners.click || []).slice()) await f({ stopPropagation() {}, preventDefault() {}, target: b }); await settle(); };

await tryCase("closed: a first draw is closed and reads nothing", async () => {
  const sent = [];
  let draws = 0;
  const ctx = {
    hass: { states: {}, user: { is_admin: true } }, state: {},
    helpers: { el, errorText: (e) => String(e && e.message) }, toast: () => {},
    actions: {
      renderRooms: () => { draws++; },
      wsCall: async (type, data) => { sent.push({ type, ...(data || {}) }); return type === "padspan_ha/vacuum_status" ? { pending: 0 } : {}; },
    },
  };
  const name = "closed: a first draw is closed and reads nothing";
  const wrap = VI.vacuumImportBlock(ctx, "main");
  await settle();
  const st = ctx.state._vacuumImport;
  check(name, st && st.open === false, st);
  check(name, wrap.children.length === 1, wrap.children.length);
  check(name, sent.length === 0, sent);
  const open = all(wrap).find(n => n.localName === "button" && n.textContent.includes("robot vacuum"));
  check(name, !!open, "no open button");
  if (!open) return;
  const opened = "closed: a press opens it and reads the robot's status";
  await press(open);
  check(opened, st.open === true && sent.length >= 1 && sent[0].type === "padspan_ha/vacuum_status", sent);
  check(opened, st.status && st.status.pending === 0, st.status);
  const shown = VI.vacuumImportBlock(ctx, "main");
  check(opened, shown.children.length === 2, shown.children.length);
  const closed = "closed: a second press closes it with no read";
  const before = sent.length, drawsBefore = draws;
  const again = all(shown).find(n => n.localName === "button" && n.textContent.includes("robot vacuum"));
  await press(again);
  check(closed, st.open === false && sent.length === before && draws === drawsBefore + 1, { open: st.open, sent: sent.length - before, draws: draws - drawsBefore });
  check(closed, VI.vacuumImportBlock(ctx, "main").children.length === 1, "closed block has more than its row");
});

function el(tag, attrs, kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else n.setAttribute(k, v);
  }
  for (const c of [].concat(kids === undefined ? [] : kids)) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  return n;
}

console.log(JSON.stringify({ cases, failures }));
