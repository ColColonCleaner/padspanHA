// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Mapping → Edit's tool row and stage (views/maps.js), run: the lit tool and
// its hint follow the tool in use, Measure shows only its own panel, a wizard
// step opens on its own tool, a view with one tool prints no layout as text,
// and names sit over the stage rather than stretched inside its SVG.

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const VIEWS_DIR = process.argv[2];
install(globalThis);

const results = {};
const check = (name, ok, detail) => { results[name] = { ok: !!ok, detail: ok ? undefined : detail }; };

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v;
    else if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  for (const c of (Array.isArray(children) ? children : [children])) {
    if (c === null || c === undefined) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}
const quiet = () => new Proxy(() => document.createElement("span"), {
  get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive || k === "toString" ? () => "" : quiet()),
  apply: () => document.createElement("span"),
});

const PLAN = () => ({
  id: "m1", name: "Main floor", floor_id: "main", image: { width: 800, height: 1200 },
  receivers: [{ id: "rx1", label: "Hall", x: 0.5, y: 0.5, room: "Kitchen" }],
  room_bounds: { Kitchen: { type: "poly", points: [[0.9, 0.1], [1, 0.1], [1, 0.3], [0.9, 0.3]] } },
});

function makeCtx(complexity) {
  const state = {
    complexity, mapsTab: "edit", settings: {}, dataMode: "live", _dataModeKnown: true, view: "maps", activeMapId: "m1",
    maps: { list: [PLAN()] },
    model: { floors: [{ id: "main", name: "Main", level: 0 }], map_transforms: {}, areas: [{ name: "Kitchen", floor_id: "main" }] },
  };
  return {
    state,
    hass: { states: {}, user: { is_admin: true } },
    helpers: new Proxy({ el, esc: (s) => String(s ?? ""), helpBtn: () => el("button", {}, "?"), roomColor: () => "#52b788",
      mapImageUrl: () => "/x.png", pill: (t) => el("span", {}, String(t ?? "")) },
      { get: (t, k) => (k in t ? t[k] : quiet()) }),
    actions: new Proxy({ renderRooms: () => {}, wsCall: async () => ({}), callWS: async () => ({}), mapsSetActive: () => {} },
      { get: (t, k) => (k in t ? t[k] : quiet()) }),
    toast: () => {},
  };
}

function walk(node, visit) { visit(node); for (const c of node.childNodes || []) walk(c, visit); }
function all(node, pred) { const out = []; walk(node, (n) => { if (pred(n)) out.push(n); }); return out; }
const textOf = (n) => (n.textContent || "").trim();
const tools = (root) => all(root, (n) => n.getAttribute && n.getAttribute("data-edit-tool"));
const lit = (root) => tools(root).filter((b) => b.classList.contains("primary")).map((b) => b.getAttribute("data-edit-tool"));
const tool = (root, t) => tools(root).find((b) => b.getAttribute("data-edit-tool") === t);
const labels = (root) => all(root, (n) => n.classList && n.classList.contains("maplabel"));

const maps = await import(pathToFileURL(join(VIEWS_DIR, "maps.js")).href);

// ── Edit's tool row ──────────────────────────────────────────────────────────
{
  const ctx = makeCtx("advanced");
  const root = maps.render(ctx); await flush();
  check("a plan opens on Radios, lit", JSON.stringify(lit(root)) === '["receivers"]' && ctx.state.maps._mode === "receivers", lit(root));
  for (const [t, hint] of [["rooms", "Click map to add points"], ["barriers", "Click to draw wall"], ["measure", "Click two points"], ["receivers", "Double-click map to place receiver"]]) {  // "radio" → "receiver" (review 2026-11-11, C7)
    tool(root, t).click();
    await flush();
    check(`${t}: lit, and the only one`, JSON.stringify(lit(root)) === JSON.stringify([t]) && ctx.state.maps._mode === t, lit(root));
    check(`${t}: its hint`, textOf(root).includes(hint), textOf(root).slice(0, 300));
  }
  // Review 2026-11-11 (C7): the tool a person reads is "Receivers" (it said Radios), and its list "Live BLE Receivers".
  check("the receivers tool reads Receivers, its list Live BLE Receivers", tool(root, "receivers").textContent === "Receivers"
    && !/\bRadios?\b/.test(textOf(root)) && /Live BLE Receivers|No live BLE receivers|see your BLE receivers/.test(textOf(root)), textOf(root).slice(0, 400));
  tool(root, "barriers").click(); await flush();
  check("Signal walls lit loses its tint, which would hide the highlight", !tool(root, "barriers").getAttribute("style"), tool(root, "barriers").getAttribute("style"));
  check("Measure, not lit, keeps its tint", /background/.test(tool(root, "measure").getAttribute("style") || ""), tool(root, "measure").getAttribute("style"));

  tool(root, "measure").click(); await flush();
  const m = textOf(root);
  check("Measure shows its own panel", /Reference Distance Calibration/.test(m), m.slice(0, 300));
  check("Measure does not show the Rooms tool", !/Room boundary tools|Polygon layers|Start drawing|Choose room/.test(m), m.slice(0, 600));
  check("Measure does not show Suggest Placement", !/Suggest Placement/.test(m), m.slice(0, 300));
  tool(root, "rooms").click(); await flush();
  check("Rooms still shows the Rooms tool", /Room boundary tools/.test(textOf(root)), textOf(root).slice(0, 300));
}

// ── a wizard step opens on its own tool, on a plan not yet open ──────────────
for (const [complexity, step, want] of [["advanced", 2, "measure"], ["advanced", 3, "rooms"], ["advanced", 4, "receivers"], ["basic", 2, "measure"]]) {
  const ctx = makeCtx(complexity);
  ctx.state._mapsWizard = { step, mapId: "m1" };
  // 2026-11-13 (D1): step 2 is Edit → Measure on a plan that has a scale (measuring it again); a plan with none gets the
  // one-length screen instead (tests/js/scale_nudge.mjs).
  if (step === 2) ctx.state.model.map_transforms = { m1: { origin_x_m: 0, origin_y_m: 0, scale_x_m: 10, scale_y_m: 10 } };
  const root = maps.render(ctx); await flush();
  check(`${complexity} wizard step ${step} opens on ${want}`, ctx.state.maps._mode === want && JSON.stringify(lit(root)) === JSON.stringify([want]), [ctx.state.maps._mode, lit(root)]);
}

// ── the layout as text: the full editor only ─────────────────────────────────
{
  const adv = maps.render(makeCtx("advanced")); await flush();
  check("Advanced's Edit keeps the layout as text", /Room bounds:/.test(textOf(adv)), textOf(adv).slice(-200));
  const ctx = makeCtx("basic");
  ctx.state._mapsWizard = { step: 3, mapId: "m1" };
  const wiz = maps.render(ctx); await flush();
  check("a Basic wizard step has none", !/Room bounds:/.test(textOf(wiz)), textOf(wiz).slice(-200));
}

// ── names on the stage ───────────────────────────────────────────────────────
{
  const ctx = makeCtx("advanced");
  const root = maps.render(ctx); await flush();
  check("no name inside the stage's stretched SVG", !all(root, (n) => n.localName === "text").length, null);
  const k = labels(root).filter((n) => textOf(n) === "Kitchen");
  check("the room's name is over the stage, once", k.length === 1, k.length);
  const style = (k[0] && k[0].getAttribute("style")) || "";
  check("at the room's middle as a fraction, shifted to stay on the stage", /left:95%;top:20%;transform:translate\(-95%,-20%\)/.test(style), style);
  tool(root, "rooms").click(); await flush();
  check("a redraw does not leave a second copy", labels(root).filter((n) => textOf(n) === "Kitchen").length === 1, labels(root).length);
}

// ── a wall's name: only in the tool that works on walls ──────────────────────
{
  const ctx = makeCtx("advanced");
  ctx.state.model.map_transforms = { m1: { origin_x_m: 0, origin_y_m: 0, scale_x_m: 10, scale_y_m: 10 } };
  ctx.state.model.rf_barriers_m = [{ id: "w1", floor_id: "main", material: "metal", attenuation_dbm: 12, points_m: [[2, 2], [6, 2]] }];
  const root = maps.render(ctx); await flush();
  const wallNames = () => labels(root).filter((n) => textOf(n) === "metal (12dB)").length;
  const wallLines = () => all(root, (n) => n.localName === "polyline").length;
  check("Radios: the wall is drawn, with no name", wallLines() === 1 && wallNames() === 0, [wallLines(), wallNames()]);
  for (const [t, names] of [["barriers", 1], ["rooms", 0], ["measure", 0], ["barriers", 1], ["receivers", 0]]) {
    tool(root, t).click(); await flush();
    check(`${t}: wall name ${names ? "shown" : "hidden"}, wall still drawn, room name kept`,
      wallNames() === names && wallLines() === 1 && labels(root).some((n) => textOf(n) === "Kitchen"), [wallNames(), wallLines(), labels(root).map(textOf)]);
  }
}

// Review 2026-11-11 (item 9): a tool button asks for Setup's bar again (panel.js setupBar draws setup.js returnBar in
// place), and the bar then names the step of the tool chosen: Measure the scale, Rooms the rooms.
{
  const SETUP = await import(pathToFileURL(join(VIEWS_DIR, "setup.js")).href);
  const ctx = makeCtx("advanced");
  ctx.state._setupReturn = "receivers";
  const bars = [];
  ctx.actions.setupBar = () => { const b = SETUP.returnBar(ctx); bars.push(b ? b.textContent : null); };
  const root = maps.render(ctx); await flush();
  tool(root, "measure").click(); await flush();
  const m = bars[bars.length - 1];
  tool(root, "rooms").click(); await flush();
  const r = bars[bars.length - 1];
  check("setup bar: a tool chosen draws it again, naming that tool's step", /Set the scale/.test(m || "") && /Draw the rooms/.test(r || ""), [m, r]);
}

// ── The Sub-zones tool (T0389): only with sub-zones on (settings subzones_enabled), and its panel only then ──────
{
  const SZ_WORDS = /Sub-zones: a named area inside a room/;
  const off = makeCtx("advanced");
  const root0 = maps.render(off); await flush();
  check("sub-zones off: no Sub-zones tool", !tool(root0, "subzones"), tools(root0).map((b) => b.getAttribute("data-edit-tool")));
  const on = makeCtx("advanced");
  on.state.settings = { subzones_enabled: true };
  const root1 = maps.render(on); await flush();
  const sz = tool(root1, "subzones");
  check("sub-zones on: the Sub-zones tool is offered", !!sz, tools(root1).map((b) => b.getAttribute("data-edit-tool")));
  if (sz) {
    sz.click(); await flush();
    const root2 = maps.render(on); await flush();
    check("sub-zones on: the tool opens its panel, lit", on.state.maps._mode === "subzones" && JSON.stringify(lit(root2)) === '["subzones"]'
      && SZ_WORDS.test(textOf(root2)), [on.state.maps._mode, lit(root2)]);
    // Turned off while its tool was in use: the tool and its panel go.
    on.state.settings = { subzones_enabled: false };
    const root3 = maps.render(on); await flush();
    check("sub-zones turned off: neither the tool nor its panel stays", !tool(root3, "subzones") && !SZ_WORDS.test(textOf(root3)),
      [!!tool(root3, "subzones"), SZ_WORDS.test(textOf(root3))]);
  }
}

// ── A plan that is gone (T0389): its one-shot tool is not kept for the next plan opened ──────────────────────────
{
  const ctx = makeCtx("advanced");
  ctx.state.activeMapId = "gone";
  ctx.state.maps._openMode = "measure";
  const root0 = maps.render(ctx); await flush();
  check("plan gone: Edit says so and drops the tool it was opened with",
    /No map selected/.test(textOf(root0)) && ctx.state.maps._openMode === null, [ctx.state.maps._openMode, textOf(root0).slice(0, 200)]);
  ctx.state.activeMapId = "m1";
  const root1 = maps.render(ctx); await flush();
  check("plan gone: the next plan opens on its own first tool, not Measure",
    ctx.state.maps._mode === "receivers" && JSON.stringify(lit(root1)) === '["receivers"]', [ctx.state.maps._mode, lit(root1)]);
}

// ── Measure from the 3D Stack (T0389): a plan opened to Measure carries no measurement from another plan ─────────
{
  const ctx = makeCtx("advanced");
  ctx.state.dataMode = "sample";   // no scale reminder in Sample mode, so Measure opens the tool itself
  ctx.state.mapsTab = "stack";
  ctx.state.maps.list = [PLAN(), { ...PLAN(), id: "m2", name: "Basement" }];
  ctx.state.maps._draftMapId = "other";
  ctx.state.maps._measurements = [{ a: [0, 0], b: [1, 1], m: 3 }];
  ctx.state.maps._measurePts = [[0.5, 0.5]];
  const root = maps.render(ctx); await flush();
  const go = all(root, (n) => n.getAttribute && n.getAttribute("data-stack-go") === "measure")[0];
  check("stack: a plan with no placement offers Measure it", !!go, null);
  check("stack: the old plan's measurement is still there before Measure", ctx.state.maps._measurements.length === 1,
    ctx.state.maps._measurements);
  if (go) {
    go.click(); await flush();
    const ms = ctx.state.maps;
    const got = [ms._openMode, ms._measurements, ms._measurePts];
    check("stack: Measure opens the plan on Measure with no measurement carried",
      JSON.stringify(got) === JSON.stringify(["measure", [], []]), got);
  }
}

// ── Save Layout writes metres for a receiver pinned with none (T0389): "How can there be no position when hci0 is
// on a floor plan?" The plan is placed 10 m by 8 m from the origin; its pin at the middle is (5, 4) m. ─────────────
{
  const ctx = makeCtx("advanced");
  const plan = { ...PLAN(), receivers: [{ id: "rx1", source: "hci0", label: "hci0", x: 0.5, y: 0.5, room: "Kitchen" },
    { id: "rx2", source: "kiosk", label: "Kiosk", x: 0.1, y: 0.1, room: "Kitchen" }] };
  ctx.state.maps.list = [plan];
  ctx.state.model = { ...ctx.state.model, map_transforms: { m1: { origin_x_m: 0, origin_y_m: 0, scale_x_m: 10, scale_y_m: 8, rotation_rad: 0, shear_rad: 0 } },
    scanner_positions_m: { kiosk: { x_m: 1, y_m: 0.8, z_m: 2.4, floor_id: "main" } } };
  const sent = [];
  ctx.actions.wsCall = async (type, data) => { sent.push({ type, ...(data || {}) }); return {}; };
  const root = maps.render(ctx); await flush();
  const save = all(root, (n) => n.localName === "button" && /Save Layout$/.test(textOf(n)))[0];
  check("save layout: Edit offers Save Layout", !!save, null);
  if (save) {
    for (const f of (save._listeners.click || []).slice()) await f({ currentTarget: save, target: save, preventDefault() {}, stopPropagation() {} });
    await flush();
    const set = sent.filter((m) => m.type === "padspan_ha/fabric_scanner_position_set").map((m) => [m.source, Math.round(m.x_m * 100) / 100, Math.round(m.y_m * 100) / 100, m.floor_id]);
    check("save layout: the pinned receiver with no metres gets them, and only it", JSON.stringify(set) === JSON.stringify([["hci0", 5, 4, "main"]]), set);
  }
}

// ── The wall tool's door picker (round 7): it admits the sensors the Atlas admits (light_codes isDoorSensor), so a
// garage door and an opening sensor are offered beside a door and a window, and a motion sensor is not. ───────────
{
  const ctx = makeCtx("advanced");
  ctx.state.model = { ...ctx.state.model, map_transforms: { m1: { origin_x_m: 0, origin_y_m: 0, scale_x_m: 10, scale_y_m: 8, rotation_rad: 0, shear_rad: 0 } },
    rf_barriers_m: [{ id: "w1", name: "Back wall", floor_id: "main", material: "brick", points_m: [[1, 1], [9, 1]] }] };
  const S = (dc, name) => ({ state: "off", attributes: { device_class: dc, friendly_name: name } });
  ctx.hass.states = { "binary_sensor.front": S("door", "Front door"), "binary_sensor.garage": S("garage_door", "Garage"),
    "binary_sensor.patio": S("opening", "Patio"), "binary_sensor.bath": S("window", "Bath window"),
    "binary_sensor.hall": S("motion", "Hall motion"), "sensor.temp": { state: "20", attributes: { friendly_name: "Temp" } } };
  maps.render(ctx); await flush();
  Object.assign(ctx.state.maps, { _mode: "barriers", _doorMarkBarrierId: "w1", _doorMarkPts: [[0.3, 0.125], [0.5, 0.125]] });
  const root = maps.render(ctx); await flush();
  const offered = all(root, (n) => n.localName === "option").map((n) => n.getAttribute("value") || n.value).filter((v) => v && v.startsWith("binary_sensor."));
  check("door picker: a door, a garage door, an opening and a window, never a motion sensor",
    JSON.stringify(offered) === JSON.stringify(["binary_sensor.bath", "binary_sensor.front", "binary_sensor.garage", "binary_sensor.patio"]), offered);
}

// ── The wall tool's rows: Door only on a wall with no linked sensor, Invert only on one linked to a contact sensor (a
// lock reads locked or unlocked), Invert sends the wall's own record in metres with the reading flipped, and Cancel
// on a door being marked clears both pieces of its state. ────────────────────────────────────────────────────────
{
  const ctx = makeCtx("advanced");
  const W = (id, name, extra, y) => ({ id, name, floor_id: "main", material: "brick", attenuation_dbm: 6, points_m: [[1, y], [9, y]], ...extra });
  const raw = [W("w1", "Plain wall", {}, 1), W("w2", "Front door", { linked_entity_id: "binary_sensor.front", invert_state: false, door_material: "wood" }, 3),
    W("w3", "Lock wall", { linked_entity_id: "lock.front" }, 5)];
  ctx.state.model = { ...ctx.state.model, map_transforms: { m1: { origin_x_m: 0, origin_y_m: 0, scale_x_m: 10, scale_y_m: 8, rotation_rad: 0, shear_rad: 0 } },
    rf_barriers_m: JSON.parse(JSON.stringify(raw)) };
  const called = [];
  ctx.actions.callWS = async (m) => { called.push(m); return {}; };
  maps.render(ctx); await flush();
  ctx.state.maps._mode = "barriers";
  let root = maps.render(ctx); await flush();
  const rowsWith = (label) => all(root, (n) => n.localName === "button" && /^(Door|Invert|Inverted)$/.test(textOf(n)) && textOf(n) === label)
    .map((b) => ["Plain wall", "Front door", "Lock wall"].find((w) => textOf(b.parentNode).includes(w)) || "?");
  check("wall rows: Door only on the wall with no linked sensor", JSON.stringify(rowsWith("Door")) === '["Plain wall"]', rowsWith("Door"));
  check("wall rows: Invert only on the wall linked to a contact sensor", JSON.stringify(rowsWith("Invert")) === '["Front door"]', rowsWith("Invert"));
  const inv = all(root, (n) => n.localName === "button" && textOf(n) === "Invert")[0];
  if (inv) {
    for (const f of (inv._listeners.click || []).slice()) await f({ stopPropagation() {} });
    await flush();
    const sentBar = called.filter((m) => m.type === "padspan_ha/fabric_rf_barrier_set").map((m) => m.barrier);
    check("wall rows: Invert sends the wall's own record in metres, reading flipped",
      JSON.stringify(sentBar) === JSON.stringify([{ ...raw[1], invert_state: true }]), sentBar);
  }
  root = maps.render(ctx); await flush();
  const door = all(root, (n) => n.localName === "button" && textOf(n) === "Door")[0];
  if (door) {
    for (const f of (door._listeners.click || []).slice()) f({ stopPropagation() {} });
    await flush();
    root = maps.render(ctx); await flush();
    const armed = [ctx.state.maps._doorMarkBarrierId, JSON.stringify(ctx.state.maps._doorMarkPts)];
    const cancel = all(root, (n) => n.localName === "button" && textOf(n) === "Cancel"
      && n.parentNode && /Marking a door\/window on "Plain wall"/.test(textOf(n.parentNode)))[0];
    if (cancel) cancel.click();
    await flush();
    check("door marking: Door arms it on that wall, and Cancel clears both pieces",
      JSON.stringify([armed, ctx.state.maps._doorMarkBarrierId, ctx.state.maps._doorMarkPts]) === JSON.stringify([["w1", "[]"], null, null]),
      [armed, ctx.state.maps._doorMarkBarrierId, ctx.state.maps._doorMarkPts, !!cancel]);
  }
}

console.log(JSON.stringify(results));
