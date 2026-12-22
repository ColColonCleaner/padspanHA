// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The Objects page's Lost and Found read (views/objects.js render), RUN with a clock the harness sets: the first draw
// reads it, a redraw within a minute does not, a draw after a minute reads it again (a wall tablet left open kept
// showing where the keys were yesterday), and a failed read keeps the last good records, or {} when there were none
// (T0389).
//
// usage: objects_lost_found.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const VIEWS = process.argv[2];
if (!VIEWS) { console.error("usage: objects_lost_found.mjs <views-dir>"); process.exit(2); }
install(globalThis);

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
const settle = async () => { for (let i = 0; i < 6; i++) { await flush(); await new Promise((r) => setImmediate(r)); } };

let now = 1_000_000_000;
const realNow = Date.now;
Date.now = () => now;
const O = await import(pathToFileURL(join(VIEWS, "objects.js")).href);

try {
  let answer = () => ({ records: { "ble:AA": { room: "Kitchen", ts: 1 } } });
  const asked = [];
  const ctx = {
    state: { view: "objects", dataMode: "live", _dataModeKnown: true, complexity: "advanced", settings: {},
      live: { snapshot: { objects: { list: [] } } }, model: { floors: [], areas: [] }, maps: { list: [] } },
    hass: { states: {}, user: { is_admin: true } },
    helpers: new Proxy({ el, esc: (s) => String(s ?? ""), helpBtn: () => el("button", {}, "?"), errorText: (e) => String(e) },
      { get: (t, k) => (k in t ? t[k] : quiet()) }),
    actions: new Proxy({ renderRooms: () => {},
      wsCall: async (type) => { if (type === "padspan_ha/lost_and_found_get") { asked.push(now); return answer(); } return {}; } },
      { get: (t, k) => (k in t ? t[k] : quiet()) }),
    toast: () => {},
  };
  const draw = async () => { O.render(ctx); await settle(); };
  await draw();
  check("lost and found: the first draw reads it", [asked.length, ctx.state._lostAndFound], [1, { "ble:AA": { room: "Kitchen", ts: 1 } }]);
  now += 30_000;
  await draw();
  check("lost and found: a redraw within a minute does not read it again", asked.length, 1);
  now += 31_000;
  answer = () => { throw new Error("offline"); };
  await draw();
  check("lost and found: after a minute it is read again, and a failed read keeps the last records",
    [asked.length, ctx.state._lostAndFound], [2, { "ble:AA": { room: "Kitchen", ts: 1 } }]);
  const fresh = { ...ctx, state: { ...ctx.state, _lostAndFound: undefined, _lostAndFoundAt: 0, _lostAndFoundLoading: false } };
  O.render(fresh); await settle();
  check("lost and found: a failed first read leaves an empty set, never nothing", fresh.state._lostAndFound, {});
} catch (e) {
  failures.push(String(e && e.stack || e));
}
Date.now = realNow;

console.log(JSON.stringify({ cases, failures }));
