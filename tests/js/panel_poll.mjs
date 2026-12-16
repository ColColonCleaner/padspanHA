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

function host(view, { sinceRender = null, focused = "", fail = false, locate = false, liveView = null } = {}) {
  const p = new Host();
  const log = { renders: [], locate: 0, live: 0 };
  p._hass = {};
  p.state = { view, dataMode: "live", settings: {}, maps: { list: [{ id: "m1" }] }, model: { floors: [{ id: "main" }] },
    timing: {}, live: {} };
  if (locate) p.state._followLocateRefresh = () => { log.locate++; };
  if (liveView) p.state._liveParts = { view: liveView, update: () => { log.live++; } };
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
  return { renders: log.renders.length, locate: log.locate, live: log.live };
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
  await poll("follow", { sinceRender: 10000, locate: true }), { renders: 0, locate: 1, live: 0 });
// A page drawn once keeps its live values current through state._liveParts (Calibration → Beacon Tune, T0389).
check("a page drawn once gets its live values rewritten at each poll, with no redraw",
  await poll("calibration", { sinceRender: 60000, liveView: "calibration" }), { renders: 0, locate: 0, live: 1 });
check("another page's live values are left alone", (await poll("settings", { liveView: "calibration" })).live, 0);
check("a failed poll rewrites no live value", (await poll("calibration", { fail: true, liveView: "calibration" })).live, 0);
check("a page drawn once is left alone", (await poll("settings", { sinceRender: 60000 })).renders, 0);
check("a failed poll draws again a polled page more than 10 s old", (await poll("bluetooth", { sinceRender: 11000, fail: true })).renders, 1);
check("a failed poll leaves a polled page drawn 5 s ago", (await poll("overview", { sinceRender: 5000, fail: true })).renders, 0);
check("a failed poll never rebuilds a page drawn once, such as Calibration",
  (await poll("calibration", { sinceRender: 60000, fail: true })).renders, 0);

// ── The snapshot fetch (panel.js _getLiveSnapshot): each snapshot carries the browser's time at arrival, which every
// age in it counts from (views/live_time.js), so a clock difference between Home Assistant and the browser never
// shows in an age (T0389). A failed fetch keeps the last good snapshot.
{
  const sh = src.indexOf("  async _getLiveSnapshot(){");
  const st = src.indexOf("\n  async ", sh + 10);
  const SAMPLE = { sample: true };
  const Snap = new Function("SAMPLE_SNAPSHOT", `return class Snap {${src.slice(sh, st)}}`)(SAMPLE);
  const realNow = Date.now;
  Date.now = () => 1_700_000_000_000;
  const fetcher = (mode, answer, extra = {}) => {
    const p = new Snap();
    const asked = [];
    p.state = { dataMode: mode, _dataModeKnown: true, settings: {}, view: "monitor", live: { snapshot: { old: true } }, ...extra };
    p._callWS = async (msg) => { asked.push(msg); if (answer instanceof Error) throw answer; return { snapshot: answer }; };
    p._recomputeDerived = p._logEvent = () => {};
    p._realHass = { padspan_demo: true };
    p._sampleGateOn = () => false;
    p._ensureSampleHouse = async () => false;
    return { p, asked };
  };
  {
    const { p } = fetcher("live", { objects: { list: [] } });
    await p._getLiveSnapshot();
    check("a live snapshot carries the browser's time at arrival", p.state.live.snapshot._receivedAt, 1_700_000_000_000);
  }
  {
    const { p } = fetcher("sample", { objects: { list: [] } });
    await p._getLiveSnapshot();
    check("the demo house's snapshot carries it too", [p.state.live.snapshot._receivedAt, p.state.live.fromSample], [1_700_000_000_000, true]);
  }
  {
    const { p } = fetcher("live", new Error("gone"));
    await p._getLiveSnapshot();
    check("a failed fetch keeps the last good snapshot", p.state.live.snapshot, { old: true });
  }
  {
    const { p, asked } = fetcher("live", { objects: {} }, { view: "overview", settings: { optimize_for_scale: true } });
    await p._getLiveSnapshot();
    check("Optimize for scale asks the Overview's snapshot slim", asked[0].slim, true);
  }
  Date.now = realNow;
}

console.log(JSON.stringify({ cases, failures }));
