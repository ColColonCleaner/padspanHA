// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The panel's poll (panel.js _pollTick), RUN: the method is lifted from the shipped panel.js and run on a small
// host with a clock the harness sets. Which page a poll draws again, and when: Overview every poll, Bluetooth
// every 4.5 s (T0389), Follow, Monitor and Receivers every 20 s, Receivers never under a focused field, Follow's
// Locate card between those, and a page drawn once never. A failed poll draws again only a page the poll draws
// anyway, and only when more than 10 s old (a failure on each poll rebuilt Calibration → Beacon Tune, T0389).
//
// usage: panel_poll.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: panel_poll.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf8").replace(/\r\n/g, "\n");
const head = "  async _pollTick(){";
const tail = "\n  // ── WebSocket Helpers";
const h = src.indexOf(head), t = src.indexOf(tail, h);
if (h < 0 || t < 0) { console.log(JSON.stringify({ cases, failures: ["lift: _pollTick not found"] })); process.exit(0); }
const Host = new Function(`return class Host {${src.slice(h, t)}}`)();

// The clock the poll reads: performance.now() in milliseconds.
let now = 1_000_000;
globalThis.performance = { ...(globalThis.performance || {}), now: () => now };

function host(view, { sinceRender = null, focused = "", fail = false, locate = false } = {}) {
  const p = new Host();
  const log = { renders: [], locate: 0 };
  p._hass = {};
  p.state = { view, dataMode: "live", settings: {}, maps: { list: [{ id: "m1" }] }, model: { floors: [{ id: "main" }] },
    timing: {}, live: {} };
  if (locate) p.state._followLocateRefresh = () => { log.locate++; };
  p._lastGoodRender = sinceRender === null ? 0 : now - sinceRender;
  p.shadowRoot = { activeElement: focused ? { tagName: focused } : null };
  for (const m of ["_getMapsList", "_getModel", "_getStatus", "_fetchSettings", "_getVersionInfo"]) p[m] = async () => {};
  p._getLiveSnapshot = async () => { if (fail) throw new Error("poll failed"); };
  p._settingsPollTs = p._versionPollTs = Date.now();
  p._checkBuild = p._updateBadges = p._updateStatusDot = p._notePollError = () => {};
  p._scheduleRender = (fromPoll) => { log.renders.push(fromPoll); };
  return { p, log };
}

async function poll(view, opts) {
  const { p, log } = host(view, opts);
  await p._pollTick();
  return { renders: log.renders.length, locate: log.locate };
}

check("Overview draws again on every poll", (await poll("overview", { sinceRender: 1000 })).renders, 1);
check("Bluetooth draws again 5 s after its last draw", (await poll("bluetooth", { sinceRender: 5000 })).renders, 1);
check("Bluetooth waits 3 s after its last draw", (await poll("bluetooth", { sinceRender: 3000 })).renders, 0);
check("Bluetooth never drawn yet draws", (await poll("bluetooth")).renders, 1);
check("Receivers draws again after 25 s", (await poll("receivers", { sinceRender: 25000 })).renders, 1);
check("Receivers waits 10 s after its last draw", (await poll("receivers", { sinceRender: 10000 })).renders, 0);
check("Receivers is never drawn under a focused field", (await poll("receivers", { sinceRender: 25000, focused: "INPUT" })).renders, 0);
check("Receivers draws again with a button focused", (await poll("receivers", { sinceRender: 25000, focused: "BUTTON" })).renders, 1);
check("Monitor draws again after 25 s", (await poll("monitor", { sinceRender: 25000 })).renders, 1);
check("Follow between its draws refreshes the Locate card only",
  await poll("follow", { sinceRender: 10000, locate: true }), { renders: 0, locate: 1 });
check("a page drawn once is left alone", (await poll("settings", { sinceRender: 60000 })).renders, 0);
check("a failed poll draws again a polled page more than 10 s old", (await poll("bluetooth", { sinceRender: 11000, fail: true })).renders, 1);
check("a failed poll leaves a polled page drawn 5 s ago", (await poll("overview", { sinceRender: 5000, fail: true })).renders, 0);
check("a failed poll never rebuilds a page drawn once, such as Calibration",
  (await poll("calibration", { sinceRender: 60000, fail: true })).renders, 0);

console.log(JSON.stringify({ cases, failures }));
