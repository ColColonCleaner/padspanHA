// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// _renderCurrentView's focused-field guard, RUN rather than read.
//
// Review round 5, 2026-09-23: a poll render skipped for a focused input
// stamped _lastGoodRender so the watchdog wouldn't rebuild mid-typing — but
// with no limit, a field left focused on an idle wall screen kept the live
// view frozen for good. The stamp now needs someone to have used the page in
// the last 2 minutes; past that the watchdog is free to step in.
//
// Same extraction technique as poll_settings_throttle.mjs.
//
// Run:  node tests/js/focus_guard_cap.mjs <panel.js path>

import { readFileSync } from "node:fs";

const PANEL = process.argv[2];
if (!PANEL) { console.error("usage: focus_guard_cap.mjs <panel.js>"); process.exit(2); }

const src = readFileSync(PANEL, "utf8");
const ok = [], fail = [];

function extractMethod(name) {
  const re = new RegExp(`^\\s{2}(?:async\\s+)?${name}\\s*\\(`, "m");
  const m = re.exec(src);
  if (!m) throw new Error(`could not find method ${name}() in panel.js — renamed? update this test`);
  let p = src.indexOf("(", m.index), depth = 0, bodyStart = -1;
  for (let j = p; j < src.length; j++) {
    const c = src[j];
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (!depth) { bodyStart = src.indexOf("{", j); break; } }
  }
  if (bodyStart < 0) throw new Error(`could not find the body of ${name}()`);
  depth = 0;
  for (let j = bodyStart; j < src.length; j++) {
    const c = src[j];
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (!depth) return src.slice(m.index, j + 1); }
  }
  throw new Error(`unbalanced braces reading ${name}()`);
}

const render = new Function(`const obj = { ${extractMethod("_renderCurrentView")} }; return obj._renderCurrentView;`)();

let now = 1_000_000;
globalThis.performance = { now: () => now };

function panel(lastInteraction) {
  return {
    state: { view: "follow" },
    _lastGoodRender: 0,
    _lastUserInteraction: lastInteraction,
    // Past the guard means a real render was attempted; stop there.
    get $content() { throw new Error("rendered"); },
    shadowRoot: { querySelector: (q) => (q === ":focus" ? { tagName: "SELECT" } : null) },
    // 2026-11-13: each render first asks whether Setup is in the menu (owner's D4); not what this test is about.
    _setupInMenu: () => false, _setupMenuShown: false,
    _wifiProbe: () => {},   // 2026-11-22: whether UniFi Utopia's Wi-Fi survey is there; not this test's business
    _syncAddress: () => {}, // T0389: the address follows the page (tests/test_panel_address.py); not this test's business
  };
}

function poll(p) {
  try { render.call(p, true); return "skipped"; }
  catch (e) { if (e.message === "rendered") return "rendered"; throw e; }
}

// Someone picked from a list 10 s ago: skipped, and stamped as healthy.
let p = panel(now - 10_000);
if (poll(p) === "skipped" && p._lastGoodRender === now) ok.push("recent use: skip + stamp");
else fail.push(`recent use: expected skip + stamp, got stamp=${p._lastGoodRender}`);

// The field has sat focused with nobody touching the screen for 3 min:
// still skipped (a poll never snaps it shut), but NOT stamped, so the
// watchdog's own render can recover a stalled view.
p = panel(now - 180_000);
if (poll(p) === "skipped" && p._lastGoodRender === 0) ok.push("idle focus: skip, no stamp");
else fail.push(`idle focus: expected skip without stamp, got stamp=${p._lastGoodRender}`);

// Never touched at all (focus restored by the browser): no stamp either.
p = panel(0);
if (poll(p) === "skipped" && p._lastGoodRender === 0) ok.push("never used: no stamp");
else fail.push(`never used: expected no stamp, got stamp=${p._lastGoodRender}`);

// T0389: a field marked data-keep-focus (a search box) takes its focus back after the redraw, so a poll redraws past
// it once nobody has typed for 3 s; within 3 s the redraw waits; a plain input still holds every poll back. Past the
// guard, the redraw notes the scroll of each list it keeps, the Bluetooth lists (.bt-list, .bt-panel) among them.
{
  const asked = [];
  const doc0 = globalThis.document;
  globalThis.document = { createDocumentFragment() { throw new Error("rendered"); } };
  globalThis.VIEWS = {};   // panel.js's module map of views, which the lifted method reads as a global
  const field = (keep) => ({ tagName: "INPUT", hasAttribute: (a) => keep && a === "data-keep-focus" });
  const typed = (keep, lastInteraction) => ({
    state: { view: "bluetooth" }, _lastGoodRender: 0, _lastUserInteraction: lastInteraction,
    $content: { isConnected: true, scrollTop: 0, querySelectorAll: (sel) => { asked.push(sel); return []; } },
    shadowRoot: { querySelector: (q) => (q === ":focus" ? field(keep) : null) },
    _setupInMenu: () => false, _setupMenuShown: false, _wifiProbe: () => {}, _syncAddress: () => {},
  });
  if (poll(typed(true, now - 10_000)) === "rendered" && asked.includes(".bt-list") && asked.includes(".bt-panel"))
    ok.push("search box: the poll redraws past it and keeps the Bluetooth lists' scroll");
  else fail.push(`search box: expected a redraw that notes .bt-list and .bt-panel, asked ${JSON.stringify(asked)}`);
  if (poll(typed(true, now - 1_000)) === "skipped") ok.push("search box: within 3 s of typing the redraw waits");
  else fail.push("search box: expected a skip within 3 s of typing");
  if (poll(typed(false, now - 10_000)) === "skipped") ok.push("plain input: the poll still waits");
  else fail.push("plain input: expected a skip");
  globalThis.document = doc0;
  delete globalThis.VIEWS;
}

// Review 2026-11-11 (B4): a deep link straight to a view not loaded yet (?view=maps&tab=lights, the Atlas's "✎ Edit
// map") drew its placeholder for good; the placeholder now loads the view and draws it when it lands, once.
{
  const loads = [];
  let land;
  const loadMissing = new Function("_VIEW_PATHS", "_loadView",
    `const obj = { ${extractMethod("_loadMissingView")} }; return obj._loadMissingView;`)({ maps: "./views/maps.js" },
    (id) => { loads.push(id); return new Promise(r => { land = r; }); });
  const p = { state: { view: "maps" }, renders: 0, _scheduleRender() { this.renders++; } };
  loadMissing.call(p, "maps"); loadMissing.call(p, "maps"); loadMissing.call(p, "nowhere");
  land({ render() {} });
  await Promise.resolve(); await Promise.resolve();
  if (JSON.stringify(loads) === '["maps"]' && p.renders === 1) ok.push("deep link: the view loads and draws once");
  else fail.push(`deep link: expected one load and one draw, got ${JSON.stringify(loads)} / ${p.renders}`);
  p.state.view = "settings"; loadMissing.call(p, "maps"); land({ render() {} });
  await Promise.resolve(); await Promise.resolve();
  if (p.renders === 1) ok.push("deep link: left before it landed, nothing drawn");
  else fail.push(`deep link: left before it landed, drew ${p.renders}`);
}

for (const o of ok) console.log("ok   " + o);
for (const f of fail) console.log("FAIL " + f);
process.exit(fail.length ? 1 : 0);
