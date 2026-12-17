// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The Atlas builder's map wiring (maps.js _wireLightsBuild), RUN on one stage wired again, as rebuildISO does after
// every drawing (Projects T0389 A182). A stage that lives on, as a kept card's does, must hold each listener once,
// and each handler must act on the newest build's context, not the first one's.
//
// usage: atlas_wiring.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...], counts: {...} }

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: atlas_wiring.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
const MAPS = await import(pathToFileURL(join(WWW, "views", "maps.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const model = { floors: [{ id: "main", name: "Main", base_m: 0, height_m: 2.6 }], light_positions_m: {}, room_geometry_m: {} };
const ctx = { state: { model, settings: {}, maps: { list: [] } }, actions: { renderRooms() {} }, toast() {},
  helpers: { el: (t, a, k) => { const n = document.createElement(t); return n; } } };

// One stage, as buildLightsMapCard keeps it: the stage outlives every rebuild, and each rebuild draws a new drawing
// into it (isoDiv.innerHTML = svgStr, with no host.patchSvg), which is wired again.
const isoDiv = document.createElement("div");
let svg = null;
const draw = () => {
  if (svg) isoDiv.removeChild(svg);
  svg = document.createElement("svg");
  svg.createSVGPoint = () => ({ x: 0, y: 0, matrixTransform: () => ({ x: 0, y: 0 }) });
  svg.getScreenCTM = () => null;
  isoDiv.appendChild(svg);
};
const wire = (mapState) => { draw(); MAPS._wireLightsBuild(ctx, isoDiv, {
  mapState, view: { floorGap: 150, horizGap: 0 }, lightsByEid: {}, model, onDropPlace() {}, toggle() {} }); };
const count = (n) => Object.fromEntries(Object.entries(n._listeners || {}).map(([k, v]) => [k, v.length]));

const first = { _placeQueue: ["light.a"] };
wire(first);
const once = { stage: count(isoDiv), drawing: count(svg) };
const second = { _placeQueue: ["light.b"] };
wire(second);
wire(second);
const thrice = { stage: count(isoDiv), drawing: count(svg) };
check("a stage wired three times holds each listener once, and the new drawing one wiring's", thrice, once);

// Escape clears the placement queue of the mapState it acts on: the newest build's.
first._placeQueue = ["light.a"];
second._placeQueue = ["light.b"];
isoDiv.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {}, ctrlKey: false, metaKey: false, shiftKey: false });
check("a key acts on the newest build's state", [first._placeQueue.length, second._placeQueue.length], [1, 0]);

console.log(JSON.stringify({ cases, failures, counts: { once, thrice } }));
