// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Settings → Atlas → Open screens (views/screens_card.js screensCard), RUN with a clock the harness sets: each screen's
// open time is a live age in the one format (views/live_time.js), counting up between loads, never a rounded word
// fixed until the next load (T0389).
//
// usage: screens_card_open.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const VIEWS = process.argv[2];
if (!VIEWS) { console.error("usage: screens_card_open.mjs <views-dir>"); process.exit(2); }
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
const all = (n, out = []) => { for (const c of n.childNodes || n.children || []) { out.push(c); all(c, out); } return out; };
const settle = async () => { for (let i = 0; i < 6; i++) { await flush(); await new Promise((r) => setImmediate(r)); } };

let now = 1_700_000_000_000;
const realNow = Date.now;
Date.now = () => now;
try {
  const SC = await import(pathToFileURL(join(VIEWS, "screens_card.js")).href);
  const LT = await import(pathToFileURL(join(VIEWS, "live_time.js")).href);
  const ctx = {
    state: {}, helpers: { errorText: (e) => String(e) }, toast: () => {},
    actions: { wsCall: async (type) => (type === "padspan_ha/screens_list" ? { screens: [{ name: "Kitchen wall", page: "atlas", open_s: 125 }] } : {}) },
  };
  const card = SC.screensCard(ctx, el, { screens_remote_enabled: true }, "b1");
  await settle();
  const age = all(card).find((n) => n.getAttribute && n.getAttribute("data-since") !== null);
  check("open time: a live age from the screen's open moment", age && [age.getAttribute("data-since"), age.textContent],
    [String(now - 125000), "open 2m 5s"]);
  if (age) {
    LT.tick(card, now + 60000);
    check("open time: it counts up between loads", age.textContent, "open 3m 5s");
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}
Date.now = realNow;

console.log(JSON.stringify({ cases, failures }));
