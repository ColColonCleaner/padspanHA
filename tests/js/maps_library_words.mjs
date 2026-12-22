// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Mapping → Library, drawn (views/maps.js render), RUN: the count of plans in words ("1 map", "2 maps", never
// "map(s)"), each plan's "updated" stamp as this browser's date and time, a stamp that is no time shown as it came
// (never "Invalid Date"), and the tab strip's fade where more tabs lie past an edge (T0389).
//
// usage: maps_library_words.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const VIEWS_DIR = process.argv[2];
if (!VIEWS_DIR) { console.error("usage: maps_library_words.mjs <views-dir>"); process.exit(2); }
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

const plan = (id, name, updated) => ({ id, name, floor_id: "main", updated, image: { width: 800, height: 600 }, receivers: [], room_bounds: {} });
function makeCtx(list) {
  const state = {
    complexity: "advanced", mapsTab: "library", settings: {}, dataMode: "live", view: "maps",
    maps: { list },
    model: { floors: [{ id: "main", name: "Main", level: 0 }], map_transforms: {} },
  };
  const actions = { renderRooms: () => {}, wsCall: async () => ({}), callWS: async () => ({}) };
  return {
    state, hass: { states: {} },
    helpers: new Proxy({ el, esc: (s) => String(s ?? ""), helpBtn: () => el("button", {}, "?"),
      mapImageUrl: () => "/x.png", pill: (t) => el("span", {}, String(t ?? "")) },
      { get: (t, k) => (k in t ? t[k] : quiet()) }),
    actions: new Proxy(actions, { get: (t, k) => (k in t ? t[k] : quiet()) }),
    toast: () => {},
  };
}
const all = (n, out = []) => { for (const c of n.childNodes || n.children || []) { out.push(c); all(c, out); } return out; };
// The page's text nodes (the shim names them #text), each trimmed.
const texts = (root) => all(root).filter(n => n.localName === "#text").map(n => String(n._text || "").trim()).filter(Boolean);

const maps = await import(pathToFileURL(join(VIEWS_DIR, "maps.js")).href);
const STAMP = "2026-12-01T16:05:00+00:00";
const shown = new Date(STAMP).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

try {
  const one = maps.render(makeCtx([plan("m1", "Main floor", STAMP)]));
  await flush();
  const t1 = texts(one);
  check("words: one plan is counted as 1 map", [t1.includes("1 map"), t1.some(s => s.includes("map(s)"))], [true, false]);
  check("words: the stamp is this browser's date and time", t1.some(s => s.startsWith(`updated: ${shown}`)), true);

  const two = maps.render(makeCtx([plan("m1", "Main floor", STAMP), plan("m2", "Basement", "t0")]));
  await flush();
  const t2 = texts(two);
  check("words: two plans are counted as 2 maps", t2.includes("2 maps"), true);
  check("words: a stamp that is no time is shown as it came", [t2.some(s => s.startsWith("updated: t0")),
    t2.some(s => s.includes("Invalid Date"))], [true, false]);

  // The tab strip: wider than its box, scrolled to the start, in the middle, and to the end.
  const tabs = all(two).find(n => n.localName === "div" && n.classList && n.classList.contains("tabs"));
  check("fade: the Mapping tabs are drawn", !!tabs, true);
  if (tabs) {
    const at = (scrollWidth, scrollLeft) => {
      tabs.scrollWidth = scrollWidth; tabs.clientWidth = 400; tabs.scrollLeft = scrollLeft;
      tabs.dispatchEvent({ type: "scroll" });
      return [tabs.classList.contains("more-start"), tabs.classList.contains("more-end")];
    };
    check("fade: at the start, only the end fades", at(900, 0), [false, true]);
    check("fade: in the middle, both edges fade", at(900, 200), [true, true]);
    check("fade: at the end, only the start fades", at(900, 500), [true, false]);
    check("fade: a strip that fits fades nowhere", at(400, 0), [false, false]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
