// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The house for the AR walk (views/ar_walk_house.js, T0389 A324): a Live Aboard slot on an off-screen stage, polled until the house
// stops growing, then its triangles, and the slot given back. The slot here is a stand-in.
//
// usage: ar_walk_house.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [WWW] = process.argv.slice(2);
const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const H = await import(pathToFileURL(join(WWW, "views", "ar_walk_house.js")).href);

class Node { constructor() { this.style = { cssText: "" }; this.children = []; this.parentNode = null; }
  appendChild(c) { c.parentNode = this; this.children.push(c); return c; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; } }
const doc = () => ({ createElement: () => new Node(), body: new Node() });
const tri = (n) => ({ pos: new Float32Array(n * 9), col: new Float32Array(n * 9), triangles: n, box: { x0: 0, y0: 0, z0: 0, x1: 1, y1: 1, z1: 1 } });
const fakeLA = (counts, { attach = true, failed = null } = {}) => {
  const log = { released: [], attached: null, calls: 0 };
  const slot = { failed, attach(stage, p) { log.attached = { stage, p }; return attach; }, triangles() { const n = counts[Math.min(log.calls++, counts.length - 1)]; return n === null ? null : tri(n); } };
  return { log, LA: { liveAboardSlot: (k) => { log.key = k; return slot; }, releaseLiveAboardSlot: (k) => log.released.push(k) } };
};
const run = (LA, d, extra = {}) => H.prepareHouse({ win: { document: d }, model: { floors: [{ id: "main" }] }, load: async () => ({ data: {} }), LA, sleep: async () => {}, ...extra });

// ── the inputs of the view ──
const p = H.viewInputs({ floors: [{ id: "a" }], room_geometry_m: {} }, () => 1);
check("the view's inputs name no device, no weather, no people and no editing", Object.keys(p.lightsByEid).length === 0 && p.edit === null && p.people === null && p.tags === null && p.furnish === null && p.admin === false);
check("every floor shows, none is pulled apart, and the screen is not the sidebar", p.topFloorIds === null && p.mapOnly === false && p.kiosk === false && p.floorSteps === null);
check("the 3D file comes through the given loader", p.load() === 1 && H.viewInputs({}, null).load === null);
check("the preferences are kept in memory, so nothing of the person's is read or written", (() => { p.prefs.set("explode", 1); return p.prefs.get("explode") === "1" && p.prefs.get("none") === null; })());
check("the floors come from the model", p.floors.length === 1 && H.viewInputs(null, null).floors.length === 0);

// ── the wait ──
{
  const d = doc(), { LA, log } = fakeLA([null, 100, 250, 300, 300, 300, 300]);
  const out = await run(LA, d);
  check("it waits until the house holds its size for three polls, and gives the triangles", out.ok === true && out.triangles === 300 && out.pos.length === 2700 && log.calls === 7 && !out.partial, [out.ok, out.triangles, log.calls]);
  check("the slot is given back and the stage is gone", log.released.join() === "ar-walk" && d.body.children.length === 0);
  check("the view was attached to a stage on the page, off the screen", log.attached.stage.parentNode.style.cssText.includes("left:-10000px"));
}
{
  const d = doc(), { LA, log } = fakeLA([10, 20, 30, 40, 50, 60]);
  const out = await run(LA, d, { timeoutMs: 2000, pollMs: 500 });
  check("a house that keeps growing past the time gives what it has, marked partial", out.ok === true && out.partial === true && out.triangles > 0, out);
  check("and still gives the slot back", log.released.join() === "ar-walk" && d.body.children.length === 0);
}
{
  const d = doc(), { LA, log } = fakeLA([null]);
  const out = await run(LA, d, { timeoutMs: 1500, pollMs: 500 });
  check("a house that never draws is a timeout", out.ok === false && out.error === "timeout" && log.released.length === 1, out);
}
{
  const d = doc();
  const a = await run(fakeLA([5], { attach: false }).LA, d);
  const b = await run(fakeLA([5], { failed: "no_webgl" }).LA, d);
  check("a view that does not attach, or has failed, is an error and leaves nothing", a.ok === false && /view_failed/.test(a.error) && b.ok === false && /no_webgl/.test(b.error) && d.body.children.length === 0, [a, b]);
  const c = await run({ liveAboardSlot: () => { throw new Error("boom"); }, releaseLiveAboardSlot() {} }, doc());
  check("a slot that throws is an error", c.ok === false && /boom/.test(c.error), c);
  const e = await run({}, doc());
  check("a module with no slot is an error", e.ok === false && e.error === "no_live_aboard", e);
}

console.log(JSON.stringify({ cases, failures }));
