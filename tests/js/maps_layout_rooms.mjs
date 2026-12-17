// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Mapping → Layout's Add room and Delete room (views/maps.js _roomsTab), RUN on the drawn tab: each one keeps the open
// draft, so a corner moved and not saved yet survives the add, the delete and the next draw (T0389). Add room puts
// the new room into the draft; Delete room takes only that room out of it.
//
// usage: maps_layout_rooms.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const VIEWS_DIR = process.argv[2];
if (!VIEWS_DIR) { console.error("usage: maps_layout_rooms.mjs <views-dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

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
const rect = (x0, y0, x1, y1) => ({ type: "poly", floor_id: "main", points_m: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });

const sent = [];
const state = {
  complexity: "advanced", mapsTab: "rooms", settings: {}, dataMode: "live", _dataModeKnown: true, view: "maps",
  maps: { list: [{ id: "m1", name: "Main floor", floor_id: "main", image: { width: 800, height: 600 }, receivers: [], room_bounds: {} }] },
  model: { floors: [{ id: "main", name: "Main", level: 0 }], map_transforms: {}, areas: [],
    room_geometry_m: { Kitchen: rect(0, 0, 4, 4), Den: rect(5, 0, 8, 4) } },
};
const ctx = {
  state, hass: { states: {}, user: { is_admin: true } },
  helpers: new Proxy({ el, esc: (s) => String(s ?? ""), helpBtn: () => el("button", {}, "?"), roomColor: () => "#52b788",
    mapImageUrl: () => "/x.png", pill: (t) => el("span", {}, String(t ?? "")), errorText: (e) => String(e && e.message || e) },
    { get: (t, k) => (k in t ? t[k] : quiet()) }),
  actions: new Proxy({
    renderRooms: () => {}, callWS: async () => ({}), closeModal: () => {},
    // The panel's dialog (views/ask.js): answered yes.
    openModal: (title, body) => {
      const find = (n) => (n.getAttribute && n.getAttribute("data-ask") === "yes" ? n : (n.children || []).map(find).find(Boolean));
      const yes = find(body);
      if (yes) Promise.resolve().then(() => yes.click());
    },
    wsCall: async (type, data) => {
      sent.push({ type, ...(data || {}) });
      // The floor's candidates (ws fabric_truth_candidates): the map placements give the rooms as they are.
      if (type === "padspan_ha/fabric_truth_candidates") return { transforms: { rooms: state.model.room_geometry_m, stats: {} },
        reconcilable: false, divergence: null, placements: [] };
      return {};
    },
    // The server's answer after each change: the house as the requests left it.
    modelRefresh: async () => {
      const geo = { ...state.model.room_geometry_m };
      for (const m of sent) {
        if (m.type === "padspan_ha/fabric_correct_room") geo[m.room] = { ...m.geometry, floor_id: m.floor_id };
        if (m.type === "padspan_ha/fabric_room_remove") delete geo[m.room];
      }
      state.model = { ...state.model, room_geometry_m: geo };
    },
  }, { get: (t, k) => (k in t ? t[k] : quiet()) }),
  toast: () => {},
};
const all = (n, out = []) => { for (const c of n.childNodes || n.children || []) { out.push(c); all(c, out); } return out; };
const textOf = (n) => (n.textContent || "").trim();
const press = async (b) => { for (const f of (b._listeners.click || []).slice()) await f({ currentTarget: b, target: b, preventDefault() {}, stopPropagation() {} }); await flush(); };

const maps = await import(pathToFileURL(join(VIEWS_DIR, "maps.js")).href);
try {
  let root = maps.render(ctx); await flush();
  const ms = state.maps;
  check("layout: the first draw opens a draft of the floor's rooms", Object.keys(ms._roomsDraft || {}).sort(), ["Den", "Kitchen"]);
  // An unsaved change: Kitchen's first corner moved half a metre.
  ms._roomsDraft.Kitchen.points_m[0] = [-0.5, 0];
  const moved = () => JSON.stringify((ms._roomsDraft.Kitchen || {}).points_m && ms._roomsDraft.Kitchen.points_m[0]);

  const nameIn = all(root).find(n => n.localName === "input" && n.getAttribute("placeholder") === "New room name");
  const add = all(root).find(n => n.localName === "button" && textOf(n) === "+ Add room");
  check("add: the Layout tab offers Add room", !!nameIn && !!add, true);
  if (nameIn && add) {
    nameIn.value = "Study";
    await press(add);
    check("add: the new room is in the open draft", !!ms._roomsDraft.Study, true);
    check("add: the unsaved corner survives the add", moved(), "[-0.5,0]");
    root = maps.render(ctx); await flush();
    check("add: and the next draw", moved(), "[-0.5,0]");
  }

  ms._roomsSel = ["Den"];
  root = maps.render(ctx); await flush();
  const del = all(root).find(n => n.localName === "button" && textOf(n) === "Delete \"Den\"");
  check("delete: one room chosen offers Delete", !!del, true);
  if (del) {
    await press(del);
    await flush();
    check("delete: only that room leaves the draft", Object.keys(ms._roomsDraft).sort(), ["Kitchen", "Study"]);
    check("delete: the unsaved corner survives the delete", moved(), "[-0.5,0]");
    root = maps.render(ctx); await flush();
    check("delete: and the next draw", moved(), "[-0.5,0]");
  }
  // Walls: a wall counts as moved by its id, never by its place in the list. One removed elsewhere while the draft is
  // open moves no other wall; one dragged counts once.
  const wall = (id, x) => ({ id, name: id, floor_id: "main", points_m: [[x, 0], [x, 4]] });
  state.maps = { list: state.maps.list };
  state.model = { ...state.model, rf_barriers_m: [wall("w1", 1), wall("w2", 2), wall("w3", 3)] };
  const movedWords = (root) => all(root).filter(n => n.localName === "#text").map(textOf).filter(s => /^\d+ moved$/.test(s));
  root = maps.render(ctx); await flush();
  check("walls: the first draw shows nothing moved", movedWords(root), []);
  state.model = { ...state.model, rf_barriers_m: [wall("w2", 2), wall("w3", 3)] };
  root = maps.render(ctx); await flush();
  check("walls: a wall removed elsewhere moves no other wall", movedWords(root), []);
  const w3 = state.maps._roomsBarrierDraft.find(b => b.id === "w3");
  w3.points_m = [[3.5, 0], [3.5, 4]];
  root = maps.render(ctx); await flush();
  check("walls: a wall dragged counts once", movedWords(root), ["1 moved"]);

  // Save corrections sends the moved wall as its stored record with the new points: a door's sensor, opener, lock and
  // Invert stay (fabric_rf_barrier_set replaces the wall by id).
  state.maps = { list: state.maps.list };
  const door = { ...wall("w3", 3), contact_entity: "binary_sensor.back_door", opener_entity: "cover.back", lock_entity: "lock.back",
    invert: true, material: "door" };
  state.model = { ...state.model, rf_barriers_m: [wall("w2", 2), door] };
  root = maps.render(ctx); await flush();
  state.maps._roomsBarrierDraft.find(b => b.id === "w3").points_m = [[3.5, 0], [3.5, 4]];
  root = maps.render(ctx); await flush();
  const save = all(root).find(n => n.localName === "button" && textOf(n).startsWith("💾 Save corrections"));
  check("save: Save corrections is offered", !!save, true);
  if (save) {
    sent.length = 0;
    await press(save);
    const set = sent.filter(m => m.type === "padspan_ha/fabric_rf_barrier_set").map(m => m.barrier);
    check("save: the moved wall goes as its stored record with the new points", set, [{ ...door, floor_id: "main", points_m: [[3.5, 0], [3.5, 4]] }]);
  }
  // A room dragged as a whole carries the walls drawn on its own outline, never a wall it shares with a room left in
  // place or a wall on another room; a corner dragged carries no wall. The drag runs as the tab wires it: a press on
  // the selected room's shape, then moves and a release on the window, over a laid-out overlay 800 by 600 pixels.
  {
    const proto = Object.getPrototypeOf(document.createElement("div"));
    Object.defineProperty(proto, "isConnected", { configurable: true, get() {
      for (let n = this; n; n = n.parentNode) { const p = n.parentNode; if (!p) return n === document; if (!p.children.includes(n)) return false; }
      return false;
    } });
    const rect0 = proto.getBoundingClientRect;
    proto.getBoundingClientRect = function () {
      return String(this.className || "").includes("mapoverlay") ? { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }
        : (rect0 ? rect0.call(this) : { left: 0, top: 0, width: 0, height: 0 });
    };
    const winL = {};
    globalThis.addEventListener = (type, fn) => { (winL[type] ||= []).push(fn); };
    globalThis.removeEventListener = (type, fn) => { winL[type] = (winL[type] || []).filter(f => f !== fn); };
    const mouse = (type, x, y) => ({ type, button: 0, clientX: x, clientY: y, shiftKey: false, altKey: false, preventDefault() {}, stopPropagation() {} });
    const dragFrom = (node, dx) => {
      for (const f of (node._listeners.mousedown || []).slice()) f(mouse("mousedown", 100, 100));
      for (const f of (winL.mousemove || []).slice()) f(mouse("mousemove", 100 + dx, 100));
      for (const f of (winL.mouseup || []).slice()) f(mouse("mouseup", 100 + dx, 100));
    };
    const bars = [
      { id: "open_north", name: "Loft edge", floor_id: "main", material: "open", points_m: [[1, 0.02], [3, -0.03]] },
      { id: "shared", name: "Shared", floor_id: "main", material: "brick", points_m: [[4.05, 0.5], [4.05, 2.5]] },
      { id: "b_door", name: "B door", floor_id: "main", material: "wood", points_m: [[5, 3], [6, 3]] },
    ];
    // The first draw opens the floor's draft; the room is chosen after it, as a click chooses it.
    const open = async () => { root = maps.render(ctx); await flush(); state.maps._roomsSel = ["A"]; root = maps.render(ctx); document.body.replaceChildren(root); await flush(); };
    state.maps = { list: state.maps.list };
    state.model = { ...state.model, room_geometry_m: { A: rect(0, 0, 4, 3), B: rect(4.1, 0, 8, 3) }, rf_barriers_m: JSON.parse(JSON.stringify(bars)) };
    await open();
    const ms2 = state.maps;
    const shape = all(root).find(n => n.localName === "polygon" && n.getAttribute("data-room-handle") === "1");
    check("move: the selected room's shape can be dragged", !!shape, true);
    if (shape) {
      const x0 = ms2._roomsDraft.A.points_m[0][0];
      dragFrom(shape, 80);
      const dx = Math.round((ms2._roomsDraft.A.points_m[0][0] - x0) * 1000) / 1000;
      const wallX = (id) => ms2._roomsBarrierDraft.find(b => b.id === id).points_m.map(p => p[0]);
      check("move: the room moved", dx > 0, true);
      check("move: the wall on its own outline moved with it", wallX("open_north").map(x => Math.round(x * 1000) / 1000),
        [1 + dx, 3 + dx].map(x => Math.round(x * 1000) / 1000));
      check("move: the shared wall and the other room's wall stayed", [wallX("shared"), wallX("b_door")], [[4.05, 4.05], [5, 6]]);
    }
    // A corner of the selected room, dragged: the room changes shape, and no wall moves.
    state.maps = { list: state.maps.list };
    state.model = { ...state.model, room_geometry_m: { A: rect(0, 0, 4, 3), B: rect(4.1, 0, 8, 3) }, rf_barriers_m: JSON.parse(JSON.stringify(bars)) };
    await open();
    const ms3 = state.maps;
    const corner = all(root).find(n => n.localName === "div" && String(n.title || "").startsWith("A corner 2"));
    check("corner: the selected room offers its corners", !!corner, true);
    if (corner) {
      const before = JSON.stringify(ms3._roomsBarrierDraft);
      const c0 = JSON.stringify(ms3._roomsDraft.A.points_m[1]);
      for (const f of (corner._listeners.mousedown || []).slice()) f({ ...mouse("mousedown", 100, 100), altKey: true });
      for (const f of (winL.mousemove || []).slice()) f({ ...mouse("mousemove", 180, 100), altKey: true });
      for (const f of (winL.mouseup || []).slice()) f(mouse("mouseup", 180, 100));
      check("corner: a corner drag reshapes the room and carries no wall",
        [JSON.stringify(ms3._roomsDraft.A.points_m[1]) !== c0, JSON.stringify(ms3._roomsBarrierDraft) === before], [true, true]);
    }
    document.body.replaceChildren();
  }

  // Add a receiver: each receiver Home Assistant reports with no place in metres, an ignored one left out, lands in
  // the middle of the floor's rooms, and Save corrections writes it as a moved one.
  {
    state.maps = { list: state.maps.list };
    state.settings = { excluded_scanners: ["ignored:radio"] };
    state.live = { snapshot: { ble: { radios: [{ source: "hci0" }, { source: "ignored:radio" }, { source: "placed:radio" }] } } };
    state.model = { ...state.model, room_geometry_m: { A: rect(0, 0, 4, 2), B: rect(4, 0, 8, 2) }, rf_barriers_m: [],
      scanner_positions_m: { "placed:radio": { x_m: 1, y_m: 1, z_m: 2.4, floor_id: "main" } } };
    root = maps.render(ctx); await flush();
    const row = all(root).find(n => n.getAttribute && n.getAttribute("data-layout-add-receiver") !== null);
    const offered = row ? all(row).filter(n => n.localName === "option").map(n => n.getAttribute("value")) : null;
    check("receiver: Layout offers only the receivers with no place, not an ignored one", offered, ["hci0"]);
    const addBtn = row && all(row).find(n => n.localName === "button" && textOf(n) === "Add a receiver");
    if (addBtn) {
      const pick = all(row).find(n => n.localName === "select");
      pick.value = "hci0";
      await press(addBtn);
      const d = (state.maps._roomsScannerDraft || {}).hci0 || null;
      check("receiver: it lands in the middle of the floor's rooms", d && [d.x_m, d.y_m, d.z_m, d.floor_id], [4, 1, 2.4, "main"]);
      root = maps.render(ctx); await flush();
      const save = all(root).find(n => n.localName === "button" && textOf(n).startsWith("💾 Save corrections"));
      sent.length = 0;
      if (save) await press(save);
      const set = sent.filter(m => m.type === "padspan_ha/fabric_scanner_position_set").map(m => [m.source, m.x_m, m.y_m, m.z_m, m.floor_id]);
      check("receiver: Save corrections writes it", set, [["hci0", 4, 1, 2.4, "main"]]);
    }
  }

  // The robot vacuum's import (vacuum_import.js): in the floor plan import's card, after its .sh3d import, while
  // Robot Vacuum Import is on and for an administrator only (test_vacuum_import.py, T0389).
  {
    const place = () => {
      const r = maps.render(ctx);
      const sh3d = all(r).find(n => n.localName === "button" && /^📐 Import floorplan \(\.sh3d/.test(textOf(n)));
      let card = sh3d;
      while (card && !(card.className && /\bcard\b/.test(card.className))) card = card.parentNode;
      if (!card) return { sh3d: !!sh3d, card: false };
      const kids = Array.from(card.children || []);
      const rowOf = (n) => kids.findIndex(k => k === n || all(k).includes(n));
      const block = all(card).find(n => n.localName === "button" && textOf(n) === "🤖 Import from a robot vacuum");
      return { sh3d: true, card: true, block: !!block, after: !!block && rowOf(block) > rowOf(sh3d) };
    };
    const was = state.settings, admin = ctx.hass.user.is_admin;
    state.settings = { ...was, vacuum_import_enabled: true };
    const on = place();
    ctx.hass.user.is_admin = false;
    const notAdmin = place();
    ctx.hass.user.is_admin = admin;
    state.settings = { ...was, vacuum_import_enabled: false };
    const off = place();
    state.settings = was;
    check("import: the robot vacuum's import sits after the .sh3d import, while on, for an administrator",
      [on, notAdmin.block, off.block], [{ sh3d: true, card: true, block: true, after: true }, false, false]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
