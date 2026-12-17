// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The Atlas page's toast (lights_panel.js _toast), RUN: lifted from the shipped file. A message stays long enough to
// read, 60 ms a character between 3.5 s and 10 s; a caller that ties a message to a window passes its own time; a new
// toast replaces the last instead of landing on it (T0389).
//
// usage: atlas_toast.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: atlas_toast.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "lights_panel.js"), "utf-8").replace(/\r\n/g, "\n");
const head = "  _toast(msg, isError=false, durationMs=null){";
const a = src.indexOf(head);
let body = null;
if (a >= 0) {
  let depth = 0;
  for (let j = src.indexOf("{", a); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && !--depth) { body = src.slice(a, j + 1); break; }
  }
}

try {
  if (!body) throw new Error("lights_panel.js has no _toast(msg, isError=false, durationMs=null)");
  const T = new Function(`return class T {${body}}`)();
  const timers = [];
  const realSet = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms) => { timers.push(ms); return 0; };
  const p = new T();
  const shown = () => (document.body.children || []).filter((n) => n.style && /z-index:10001/.test(n.style.cssText || "")).map((n) => n.textContent);
  p._toast("Saved");
  p._toast("x".repeat(100));
  p._toast("y".repeat(500));
  p._toast("Tap again to turn off every emergency light", true, 3000);
  globalThis.setTimeout = realSet;
  check("toast: 60 ms a character between 3.5 s and 10 s", timers.slice(0, 3), [3500, 6000, 10000]);
  check("toast: a message tied to a window keeps its own time", timers[3], 3000);
  check("toast: a new toast replaces the last", shown(), ["Tap again to turn off every emergency light"]);
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
