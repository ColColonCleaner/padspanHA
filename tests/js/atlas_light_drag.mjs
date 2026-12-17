// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// A light dragged on the Atlas builder's map (maps.js _wireLightsBuild, the marker drag), RUN on a stand-in stage:
// the move keeps the sizing, turn and colour that the draft holds and nobody saved yet; the dragged light takes its
// room's floor, not the floor of the height it is drawn at; a light in an outdoor room takes no outdoor floor; a
// plain tap toggles the light and writes no draft (T0389).
//
// usage: atlas_light_drag.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: atlas_light_drag.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
if (!globalThis.CSS) globalThis.CSS = { escape: (s) => String(s) };
const MAPS = await import(pathToFileURL(join(WWW, "views", "maps.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const rect = (floor_id, x0, y0, x1, y1) => ({ type: "poly", floor_id, points_m: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const MODEL = () => ({
  floors: [{ id: "main", name: "Main", level: 0, base_m: 0, height_m: 2.6 }, { id: "upper", name: "Upper", level: 1, base_m: 2.6, height_m: 2.6 }],
  room_geometry_m: { Kitchen: rect("main", 0, 0, 6, 4), Office: rect("upper", 0, 0, 6, 4), Shed: rect("__outside__", 8, 0, 10, 2) },
  light_positions_m: {},
});

// One stage with one marker, drawn at the main floor's height (data-z 0) whatever its room.
function stage(eid) {
  const isoDiv = document.createElement("div");
  const svg = document.createElement("svg");
  svg.createSVGPoint = () => { const p = { x: 0, y: 0 }; p.matrixTransform = () => ({ x: p.x, y: p.y }); return p; };
  svg.getScreenCTM = () => ({ inverse: () => ({}) });
  const g = document.createElement("g");
  g.setAttribute("class", "lhex");
  g.setAttribute("data-eid", eid);
  g.setAttribute("data-z", "0");
  g.setAttribute("data-cx", "100");
  g.setAttribute("data-cy", "100");
  svg.appendChild(g);
  isoDiv.appendChild(svg);
  return { isoDiv, g };
}
const ev = (type, x, y) => ({ type, button: 0, pointerType: "mouse", pointerId: 1, clientX: x, clientY: y,
  preventDefault() {}, stopPropagation() {}, altKey: false, shiftKey: false });
const fire = (n, e) => { for (const f of (n._listeners[e.type] || []).slice()) f(e); };

function drag({ eid, area, model, draft, dx = 60 }) {
  const ctx = { state: { model, settings: {}, maps: { list: [] } }, actions: { renderRooms() {} }, toast() {},
    helpers: { el: (t) => document.createElement(t) } };
  const toggled = [];
  const mapState = { _lightsDraftM: draft || {} };
  const { isoDiv, g } = stage(eid);
  MAPS._wireLightsBuild(ctx, isoDiv, { mapState, view: { floorGap: 150, horizGap: 0 }, model,
    lightsByEid: { [eid]: { entity_id: eid, friendly_name: "Lamp", area_name: area } }, onDropPlace() {}, toggle: (e) => toggled.push(e) });
  fire(g, ev("pointerdown", 100, 100));
  if (dx) fire(g, ev("pointermove", 100 + dx, 100));
  fire(g, ev("pointerup", 100 + dx, 100));
  return { entry: (mapState._lightsDraftM || {})[eid] || null, toggled, mapState };
}

try {
  {
    const model = MODEL();
    model.light_positions_m["light.a"] = { x_m: 1, y_m: 1, floor_id: "main", width_cm: 0, rotation: 0 };
    const { entry } = drag({ eid: "light.a", area: "Kitchen", model,
      draft: { "light.a": { x_m: 1, y_m: 1, floor_id: "main", width_cm: 120, height_cm: 20, rotation: 30, color: "#ff0000", label: "Valance" } } });
    check("drag: a move keeps the unsaved size, turn and colour",
      entry && [entry.width_cm, entry.height_cm, entry.rotation, entry.color, entry.label, entry.source], [120, 20, 30, "#ff0000", "Valance", "manual"]);
    check("drag: the light moved", !!entry && (entry.x_m !== 1 || entry.y_m !== 1), true);
  }
  {
    const { entry } = drag({ eid: "light.b", area: "Office", model: MODEL() });
    check("drag: the light takes its room's floor, not the drawn height's", entry && entry.floor_id, "upper");
  }
  {
    const model = MODEL();
    model.light_positions_m["light.c"] = { x_m: 9, y_m: 1, floor_id: "__outside__" };
    const { entry } = drag({ eid: "light.c", area: "Shed", model });
    check("drag: an outdoor room and an outdoor placement give no outdoor floor", !!entry && entry.floor_id !== "__outside__", true);
  }
  {
    const { entry, toggled } = drag({ eid: "light.d", area: "Kitchen", model: MODEL(), dx: 0 });
    check("drag: a plain tap toggles the light and writes no draft", [toggled, entry], [["light.d"], null]);
  }
  // Easy mode: a new light is placed by moving OR sizing it, so Transform's handles show on a selected light that has
  // no saved place yet, as on a placed one (test_lights_transform.py, T0389).
  for (const [name, placed] of [["transform: a selected light with no saved place gets the handles", false],
                                 ["transform: a selected placed light gets the handles", true]]) {
    const model = MODEL(), eid = placed ? "light.p" : "light.n";
    if (placed) model.light_positions_m[eid] = { x_m: 1, y_m: 1, floor_id: "main" };
    const ctx = { state: { model, settings: {}, maps: { list: [] } }, actions: { renderRooms() {} }, toast() {},
      helpers: { el: (t) => document.createElement(t) } };
    const { isoDiv, g } = stage(eid);
    g.className = "lhex";   // the selection finds its marker by g.lhex[data-eid]; the shim matches a class by className
    // A browser reads CSS.escape's "light\.p" inside the quoted attribute value as "light.p"; the shim compares the
    // raw text, so the escape is the identity for this build.
    const css = globalThis.CSS;
    globalThis.CSS = { ...(css || {}), escape: (s) => String(s) };
    try {
      MAPS._wireLightsBuild(ctx, isoDiv, { mapState: { _lightsDraftM: {}, _lightsTransform: true, _selLight: { eid } },
        view: { floorGap: 150, horizGap: 0 }, model, lightsByEid: { [eid]: { entity_id: eid, friendly_name: "Lamp", area_name: "Kitchen" } },
        onDropPlace() {}, toggle() {} });
    } finally { globalThis.CSS = css; }
    const every = (n, out = []) => { for (const c of n.children || []) { out.push(c); every(c, out); } return out; };
    check(name, every(isoDiv).filter(n => n.getAttribute && n.getAttribute("class") === "lxform").length, 1);
  }
  // The transform commit: sizing a light with no saved place places it where it is drawn, on its room's floor, not the
  // floor of the height it is drawn at (test_lights_transform.py's both write paths, T0389).
  {
    const model = MODEL(), eid = "light.s";
    const ctx = { state: { model, settings: {}, maps: { list: [] } }, actions: { renderRooms() {} }, toast() {},
      helpers: { el: (t) => document.createElement(t) } };
    const { isoDiv, g } = stage(eid);
    g.className = "lhex";
    const mapState = { _lightsDraftM: {}, _lightsTransform: true, _selLight: { eid } };
    const css = globalThis.CSS;
    globalThis.CSS = { ...(css || {}), escape: (s) => String(s) };
    try {
      MAPS._wireLightsBuild(ctx, isoDiv, { mapState, view: { floorGap: 150, horizGap: 0 }, model,
        lightsByEid: { [eid]: { entity_id: eid, friendly_name: "Lamp", area_name: "Office" } }, onDropPlace() {}, toggle() {} });
    } finally { globalThis.CSS = css; }
    const every = (n, out = []) => { for (const c of n.children || []) { out.push(c); every(c, out); } return out; };
    const handle = every(isoDiv).find(n => n._listeners && (n._listeners.pointerdown || []).length && n.getAttribute("cursor") === "ew-resize")
      || every(isoDiv).find(n => n._listeners && (n._listeners.pointerdown || []).length && n.getAttribute("class") !== "lhex");
    if (handle) {
      handle.setPointerCapture = handle.releasePointerCapture = () => {};
      fire(handle, ev("pointerdown", 114, 100));
      fire(handle, ev("pointermove", 160, 100));
      fire(handle, ev("pointerup", 160, 100));
    }
    const entry = mapState._lightsDraftM[eid] || null;
    check("transform: sizing an unplaced light places it on its room's floor",
      [!!handle, !!entry && entry.x_m != null && entry.y_m != null, entry && entry.floor_id], [true, true, "upper"]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
