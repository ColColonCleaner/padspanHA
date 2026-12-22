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
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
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

function host(view, { sinceRender = null, focused = "", fail = false, locate = false, liveView = null, detail = false, versionOld = false } = {}) {
  const p = new Host();
  const log = { renders: [], locate: 0, live: 0, detail: 0 };
  if (detail) p._detailLive = { key: "k", update: () => { log.detail++; } };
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
  if (versionOld) p._versionPollTs = Date.now() - 601000;
  p._getVersionInfo = async () => { log.version = (log.version || 0) + 1; };
  p._checkBuild = () => { log.build = (log.build || 0) + 1; };
  p._updateStatusDot = p._notePollError = () => {};
  p._updateBadges = () => { log.badges = (log.badges || 0) + 1; };
  p._scheduleRender = (fromPoll) => { log.renders.push(fromPoll); };
  p._mergeHeldAds = () => {};                   // a big crowd's held adverts (upstream #91); not this test's business
  return { p, log };
}

async function poll(view, opts) {
  const { p, log } = host(view, opts);
  await p._pollTick();
  const out = { renders: log.renders.length, locate: log.locate, live: log.live };
  if (opts && opts.detail) out.detail = log.detail;
  if (opts && opts.badges) out.badges = log.badges || 0;
  if (opts && opts.build) out.build = [log.version || 0, log.build || 0];
  return out;
}

// A screen that never refreshes in full still checks the build: the poll reads the version and checks it once ten
// minutes have passed since the last read, and not before (T0389).
check("the poll checks the build ten minutes after the last version read, and not before",
  [(await poll("settings", { sinceRender: 60000, versionOld: true, build: true })).build,
   (await poll("settings", { sinceRender: 60000, build: true })).build], [[1, 1], [0, 0]]);

// The top bars' data age (T0389): each good poll, on any page, drawn again or not, paints the badges once, and the
// badges' paint (panel.js _updateBadges, lifted) paints the age.
check("each good poll paints the top bars, on a page drawn once too",
  [(await poll("settings", { sinceRender: 60000, badges: true })).badges, (await poll("overview", { sinceRender: 1000, badges: true })).badges], [1, 1]);
{
  const bh = src.indexOf("  _updateBadges(){");
  const bt = src.indexOf("\n  }\n", bh);
  if (bh < 0 || bt < 0) failures.push("lift: _updateBadges not found");
  else {
    const painted = [];
    const stub = () => { const n = document.createElement("span"); return n; };
    const B = new Function("t", "tn", `return class B {${src.slice(bh, bt + 4)}}`)((s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)), (n, a, b) => (n === 1 ? a : b));
    // Each panel method that _updateBadges reaches and this case does not name answers as a no-op.
    const b = new Proxy(new B(), { get: (o, k) => (k in o ? o[k] : (typeof k === "string" && k.startsWith("_") ? () => {} : undefined)) });
    Object.assign(b, { state: { timing: { lastRefreshMs: 1 }, status: { scan_interval: 5, status: "ok" }, complexity: "advanced", settings: {} },
      $: () => stub(), _paintDataAge: () => painted.push("age"), _paintDataModeLabel: () => painted.push("mode") });
    let threw = null;
    try { B.prototype._updateBadges.call(b); } catch (e) { threw = String(e && e.message || e); }
    check("the badges' paint paints the data mode and the age", [painted, threw], [["mode", "age"], null]);
  }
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
// An open device dialog draws its live sections again at each good poll, on any page (T0389: the dialog did not
// update).
check("an open device dialog is drawn again at each poll", (await poll("settings", { sinceRender: 60000, detail: true })).detail, 1);
check("a failed poll leaves the device dialog as it was", (await poll("overview", { fail: true, detail: true })).detail, 0);

// ── The device dialog's update (panel.js _showObjectDetail, this._detailLive), lifted from the shipped file: it
// draws the live sections again from the newest snapshot's object with the same key, never under a focused field,
// keeps the old box when the object left the snapshot, and lets go once the dialog closed.
{
  const dh = src.indexOf("    const detailKey = obj.key || obj.address || obj.entity_id");
  const dt = src.indexOf("    } };\n", dh);
  if (dh < 0 || dt < 0) { failures.push("lift: the device dialog's update not found"); }
  else {
    const make = new Function("obj", "drawLive", "liveBox", `${src.slice(dh, dt + 8)}\nreturn () => liveBox;`);
    const box = (o) => {
      const b = { obj: o, isConnected: true, kids: [] };
      b.contains = (n) => b.kids.includes(n);
      b.replaceWith = (n) => { b.isConnected = false; n.isConnected = true; };
      return b;
    };
    const dialog = ({ list, focused = null, closed = false }) => {
      const drawn = [];
      const draw = (o) => { drawn.push(o); return box(o); };
      const p = { state: { live: { snapshot: { objects: { list } } } }, shadowRoot: { activeElement: null } };
      const first = box({ key: "k", age_s: 9 });
      if (focused) { const f = { tagName: focused }; first.kids.push(f); p.shadowRoot.activeElement = f; }
      if (closed) first.isConnected = false;
      const current = make.call(p, first.obj, draw, first);
      p._detailLive.update();
      return { p, drawn, current: current() };
    };
    const fresh = { key: "k", age_s: 1 };
    {
      const { drawn, current } = dialog({ list: [{ key: "other" }, fresh] });
      check("the dialog draws its live sections from the snapshot's object with its key",
        [drawn.length, drawn[0] === fresh, current.obj === fresh, current.isConnected], [1, true, true, true]);
    }
    check("the dialog is not drawn again under a focused field",
      dialog({ list: [fresh], focused: "INPUT" }).drawn.length, 0);
    check("a focused button does not hold the dialog",
      dialog({ list: [fresh], focused: "BUTTON" }).drawn.length, 1);
    check("the dialog keeps its sections when the object left the snapshot",
      dialog({ list: [{ key: "other" }] }).drawn.length, 0);
    {
      const { p, drawn } = dialog({ list: [fresh], closed: true });
      check("a closed dialog lets go of its update", [drawn.length, p._detailLive], [0, null]);
    }
  }
}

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

// ── The age ticker (panel.js connectedCallback): the panel starts views/live_time.js's one timer on its shadow root,
// and the timer lives while the panel is on the page (T0389). The method runs up to the shadow root's rebuild, where
// the host stops it.
{
  const ch = src.indexOf("  connectedCallback(){");
  const ct = src.indexOf("    this.shadowRoot.innerHTML = `", ch);
  if (ch < 0 || ct < 0) failures.push("lift: connectedCallback's start not found");
  else {
    const started = [];
    const ready = Promise.resolve({ startTicker: (root, alive) => { started.push({ root, alive }); } });
    const start = new Function("_liveTimeReady", `return function(){${src.slice(src.indexOf("{", ch) + 1, ct)}}`)(ready);
    const root = { innerHTML: "" };
    const p = { isConnected: true, shadowRoot: null, attachShadow() { this.shadowRoot = root; return root; }, _dayOff: null };
    start.call(p);
    await Promise.resolve(); await Promise.resolve();
    const one = started[0] || {};
    const alive = typeof one.alive === "function" ? one.alive() : null;
    p.isConnected = false;
    const gone = typeof one.alive === "function" ? one.alive() : null;
    check("the panel starts the age ticker on its shadow root, alive while on the page",
      [started.length, one.root === root, alive, gone], [1, true, true, false]);
  }
}

// ── The device dialog's sources (panel.js _showObjectDetail): one row for each receiver, strongest signal first,
// through views/data_table.js as the panel draws it once that module is in (T0389).
{
  const sh = src.indexOf("        // One row for each receiver, strongest signal first");
  const st = src.indexOf("        const srcSection = ", sh);
  if (sh < 0 || st < 0) failures.push("lift: the device dialog's source table not found");
  else {
    const DT = await import(pathToFileURL(resolve(WWW, "views", "data_table.js")).href);
    const el = (tag, attrs = {}, kids = []) => {
      const n = document.createElement(tag);
      for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, String(v));
      for (const c of [].concat(kids)) if (c !== null && c !== undefined) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
      return n;
    };
    const body = src.slice(sh, st);
    const table = new Function("sources", "obj", "_friendlySource", "makeSourceRow", "t", "shellTable",
      `${body}\nreturn srcTable;`);
    const all = (n, out = []) => { for (const c of n.children || []) { out.push(c); all(c, out); } return out; };
    const order = (sources, obj = {}) => all(table(sources, obj, (s) => s, (src) => el("tr", { "data-src": src }), (s) => s,
      (opts) => DT.sortableTable({ el, ...opts }))).filter(n => n.getAttribute && n.getAttribute("data-src") !== null)
      .map(n => n.getAttribute("data-src"));
    check("the device dialog lists its sources strongest first",
      order([{ source: "far", rssi: -88, age_s: 1 }, { source: "near", rssi: -51, age_s: 3 }, { source: "mid", rssi: -70, age_s: 2 }]),
      ["near", "mid", "far"]);
    check("a source with no RSSI goes last",
      order([{ source: "none", rssi: null, age_s: 1 }, { source: "near", rssi: -51, age_s: 3 }]), ["near", "none"]);
  }
}

// ── The room dialog's device rows (panel.js _showRoomDetail): each device's age counts up while the dialog is open,
// a live age from views/live_time.js as the device dialog's are, and a plain text only until that module is in (T0389).
{
  const ah = src.indexOf("        // Counts up each second while the dialog is open, as the device dialog's ages do");
  const at = src.indexOf("        const oRow = ", ah);
  if (ah < 0 || at < 0) failures.push("lift: the room dialog's device age not found");
  else {
    const LT = await import(pathToFileURL(resolve(WWW, "views", "live_time.js")).href);
    const age = new Function("o", "LIVE_TIME", "fmtAgo", `${src.slice(ah, at)}\nreturn ageTxt;`);
    const host = { _ctx: () => ({ state: { live: { snapshot: { _receivedAt: 1_000_000 } } } }) };
    const live = age.call(host, { age_s: 42 }, LT, () => "fixed");
    check("a room dialog device age counts up",
      [live && live.getAttribute && live.getAttribute("data-since"), live && live.textContent !== undefined],
      [String(1_000_000 - 42_000), true]);
    check("before live_time.js is in, the age is plain text", age.call(host, { age_s: 42 }, null, () => "fixed"), "fixed");
    check("a device with no age shows none", age.call(host, { age_s: null }, LT, () => "fixed"), "");
  }
}

// ── Yesterday at home's link while PadSpan is open (panel.js _urlLinks, _tracebackWindow): ?view=traceback&from=&to=
// (epoch seconds) opens Traceback with that window as its one-shot preset; a link with no usable window opens
// nothing there (T0389). ────────────────────────────────────────────────────────────────────────────────────────
{
  const uh = src.indexOf("  _urlLinks(){");
  const ut = src.indexOf("\n  /** ?view=maps&robot=refit", uh);
  const wh = src.indexOf("  _tracebackWindow(q){");
  const wt = src.indexOf("\n  }\n", wh);
  if (uh < 0 || ut < 0 || wh < 0 || wt < 0) failures.push("lift: _urlLinks or _tracebackWindow not found");
  else {
    const window0 = globalThis.window;
    const L = new Function("_VIEW_PATHS", `return class L {${src.slice(uh, ut)}\n${src.slice(wh, wt + 4)}}`)({ traceback: "./views/traceback.js" });
    const follow = (search) => {
      globalThis.window = { location: { search, pathname: "/padspan-ha", href: "http://ha/padspan-ha" + search } };
      const p = new L();
      const opened = [];
      p.state = {};
      p._openCountedView = (v) => opened.push(v);
      p._robotRefitLink = () => false;
      p._robotBuildLink = () => false;
      p._linkRead = () => false;               // upstream's once-a-link guard, which reads the browser's history
      p._keepsLinkedView = () => true;
      p._linkParts = () => {};
      p._openLinkedView = (v) => opened.push(v);
      p._openPage = () => opened.push("page");
      p._urlLinks();
      return [p.state._tracebackPreset || null, opened];
    };
    check("a Traceback link opens Traceback on that window",
      follow("?view=traceback&from=1000&to=2000"), [{ start_ms: 1000000, end_ms: 2000000 }, ["traceback"]]);
    // Upstream's handler for any other ?view= opens Traceback by itself, with no preset window.
    check("a Traceback link with no usable window opens Traceback with no preset",
      [follow("?view=traceback&from=abc&to=2000"), follow("?view=traceback&from=0&to=5")], [[null, ["traceback"]], [null, ["traceback"]]]);
    globalThis.window = window0;
  }
}

console.log(JSON.stringify({ cases, failures }));
