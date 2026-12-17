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
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
