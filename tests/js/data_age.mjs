// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// How old the live data is, in the panel's top bars (panel.js _paintDataAge, T0389), run for real: the method
// lifted out of panel.js and called on a stand-in panel under the DOM shim, then the live-time ticker
// (views/live_time.js tick) counting it up.
//
// usage: data_age.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as shim from "./dom_shim.mjs";
import { pathToFileURL } from "node:url";
import { panelT } from "./panel_t.mjs";

const WWW = process.argv[2];
shim.install(globalThis);
const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
const start = src.indexOf("  _paintDataAge(){");
const end = src.indexOf("\n  _paintDataModeLabel(){", start);
const method = src.slice(start, end).trim().replace(/^_paintDataAge\(\)\{/, "").replace(/\}\s*$/, "");
const LT = await import(pathToFileURL(join(WWW, "views", "live_time.js")).href);
const { t } = panelT(src);
const make = new Function("t", "LIVE_TIME", "return function(){" + method + "};");

const failures = [];
const cases = {};
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };

function panel(state) {
  const root = document.createElement("div");
  const desk = document.createElement("span"), mob = document.createElement("span");
  desk.className = "pill hidden"; mob.className = "mobile-topbar-pill hidden";
  root.appendChild(desk); root.appendChild(mob);
  const p = { state, $: (id) => (id === "#dataAgeBadge" ? desk : id === "#mobileDataAge" ? mob : null), root, desk, mob };
  p.paint = make(t, LT).bind(p);
  return p;
}

{
  const at = Date.now() - 7000;
  const p = panel({ dataMode: "live", live: { snapshot: { _receivedAt: at } } });
  p.paint();
  check("live: both bars show the age, from the snapshot's arrival",
    !p.desk.classList.contains("hidden") && !p.mob.classList.contains("hidden")
      && p.desk.getAttribute("data-since") === String(at) && /^Updated 7s ago$/.test(p.desk.textContent), p.desk.textContent);
  LT.tick(p.root, at + 65000);
  check("live: the ticker counts it up between polls", p.desk.textContent === "Updated 1m 5s ago" && p.mob.textContent === "Updated 1m 5s ago",
    p.desk.textContent);
}
{
  const p = panel({ dataMode: "sample", live: { snapshot: { _receivedAt: Date.now() } } });
  p.paint();
  check("sample: no age shows", p.desk.classList.contains("hidden") && !p.desk.getAttribute("data-since"));
}
{
  const p = panel({ dataMode: "live", live: { snapshot: null } });
  p.paint();
  check("before the first snapshot: no age shows", p.desk.classList.contains("hidden") && p.mob.classList.contains("hidden"));
}

process.stdout.write(JSON.stringify({ cases, failures }) + "\n");
