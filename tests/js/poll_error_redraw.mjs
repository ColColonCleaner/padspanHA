// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// _pollTick's failure branch, RUN rather than read (T0389).
//
// A Firefox profile showed Calibration → Beacon Tune rebuilt every 10 s, up to
// 1.5 s each: each poll threw, and the catch called _scheduleRender() for any
// view more than 10 s old, at once and past every guard. The catch now keeps the
// error (_notePollError), and redraws only a view the poll draws again, through
// _scheduleRender(true).
//
// Run:  node tests/js/poll_error_redraw.mjs <panel.js path>

import { readFileSync } from "node:fs";

const PANEL = process.argv[2];
if (!PANEL) { console.error("usage: poll_error_redraw.mjs <panel.js>"); process.exit(2); }
const src = readFileSync(PANEL, "utf8");
const ok = [], fail = [];

/** Source of a class method `name(...)`, optionally `async`. */
function extractMethod(name) {
  const re = new RegExp(`^\\s{2}(?:async\\s+)?${name}\\s*\\(`, "m");
  const m = re.exec(src);
  if (!m) throw new Error(`could not find method ${name}() in panel.js`);
  let depth = 0, bodyStart = -1;
  for (let j = src.indexOf("(", m.index); j < src.length; j++) {
    const c = src[j];
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (!depth) { bodyStart = src.indexOf("{", j); break; } }
  }
  depth = 0;
  for (let j = bodyStart; j < src.length; j++) {
    const c = src[j];
    if (c === "{") depth++;
    else if (c === "}") { depth--; if (!depth) return src.slice(m.index, j + 1); }
  }
  throw new Error(`unbalanced braces reading ${name}()`);
}

// eslint-disable-next-line no-new-func
const methods = new Function(`return { ${extractMethod("_pollTick")}, ${extractMethod("_notePollError")} };`)();

const warned = [];
const realWarn = console.warn;
console.warn = (...a) => { warned.push(a); };

function ctx(view, failWith) {
  const renders = [];
  return {
    renders,
    _hass: {},
    state: { dataMode: "live", view, maps: { list: [{}] }, model: { floors: [{}] }, timing: {} },
    _pollInFlight: false,
    _lastGoodRender: 0,   // no good draw yet: the branch counts the view as stale

    _settingsPollTs: Date.now(),
    _versionPollTs: Date.now(),
    _getMapsList: async () => {},
    _getModel: async () => {},
    _getLiveSnapshot: async () => {},
    _getStatus: async () => { if (failWith) throw failWith; },
    _fetchSettings: async () => {},
    _updateBadges: () => {},
    _scheduleRender: (fromPoll) => { renders.push(fromPoll); },
    _pollTick: methods._pollTick,
    _notePollError: methods._notePollError,
  };
}

async function run(label, check) {
  try { await check(); ok.push(label); } catch (e) { fail.push(`${label}: ${e && e.stack ? e.stack : e}`); }
}

const boom = () => { const e = new TypeError("x is undefined"); e.stack = "_getStatus@https://ha/panel.js:3449:11\n_pollTick@https://ha/panel.js:2530:5"; return e; };

await run("a failed poll on a view drawn once (Calibration) redraws nothing", async () => {
  const c = ctx("calibration", boom());
  await c._pollTick();
  if (c.renders.length) throw new Error(`expected no redraw, got ${JSON.stringify(c.renders)}`);
});

await run("a failed poll on Overview redraws through the poll's path, never at once", async () => {
  const c = ctx("overview", boom());
  await c._pollTick();
  if (c.renders.length !== 1 || c.renders[0] !== true) throw new Error(`expected one _scheduleRender(true), got ${JSON.stringify(c.renders)}`);
});

await run("the failure is kept with its message, its first stack frame and a count in a row", async () => {
  const c = ctx("calibration", boom());
  await c._pollTick();
  await c._pollTick();
  const tm = c.state.timing;
  if (tm.pollFailStreak !== 2) throw new Error(`expected a streak of 2, got ${tm.pollFailStreak}`);
  if (!tm.lastPollError || tm.lastPollError.message !== "x is undefined") throw new Error(`message: ${JSON.stringify(tm.lastPollError)}`);
  if (tm.lastPollError.where !== "_getStatus@https://ha/panel.js:3449:11") throw new Error(`where: ${tm.lastPollError.where}`);
});

await run("the console gets one warning per distinct message, not one per poll", async () => {
  warned.length = 0;
  const c = ctx("calibration", boom());
  await c._pollTick();
  await c._pollTick();
  await c._pollTick();
  if (warned.length !== 1) throw new Error(`expected 1 warning, got ${warned.length}`);
});

await run("a good poll ends the streak", async () => {
  const c = ctx("calibration", boom());
  await c._pollTick();
  c._getStatus = async () => {};
  await c._pollTick();
  if (c.state.timing.pollFailStreak !== 0) throw new Error(`expected 0, got ${c.state.timing.pollFailStreak}`);
});

console.warn = realWarn;
for (const o of ok) console.log(`  ok   ${o}`);
for (const f of fail) console.log(`  FAIL ${f}`);
console.log(`${ok.length} passed, ${fail.length} failed`);
process.exit(fail.length ? 1 : 0);
