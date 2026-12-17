// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Manage → Data, drawn (views/manage.js render), RUN: another integration's entity is deleted only after two
// questions in the panel's own dialog, the first naming the entity and its owner; PadSpan's own entity asks once; a
// No at either question deletes nothing. A backup's restore ticks Maps and Model together, both ways (T0389).
//
// usage: manage_data.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const VIEWS = process.argv[2];
if (!VIEWS) { console.error("usage: manage_data.mjs <views-dir>"); process.exit(2); }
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
const all = (n, out = []) => { for (const c of n.childNodes || n.children || []) { out.push(c); all(c, out); } return out; };
const textOf = (n) => (n.textContent || "").trim();
const settle = async () => { for (let i = 0; i < 8; i++) { await flush(); await new Promise((r) => setImmediate(r)); } };

const M = await import(pathToFileURL(join(VIEWS, "manage.js")).href);

// answers: one "yes" or "no" for each question in turn.
function page(answers) {
  const asked = [], deleted = [];
  const state = {
    manageTab: "data", dataMode: "live", _dataModeKnown: true, complexity: "advanced", view: "manage", settings: {},
    live: { snapshot: { objects: { list: [
      { kind: "entity", entity_id: "device_tracker.bermuda_phone", name: "Phone" },
      { kind: "entity", entity_id: "sensor.padspan_kitchen", name: "Kitchen" },
    ] } } },
    model: { floors: [], areas: [] }, maps: { list: [] },
  };
  const ctx = {
    state,
    hass: { states: {}, user: { is_admin: true },
      entities: { "device_tracker.bermuda_phone": { platform: "bermuda" }, "sensor.padspan_kitchen": { platform: "padspan_ha" } } },
    helpers: new Proxy({ el, esc: (s) => String(s ?? ""), helpBtn: () => el("button", {}, "?"), errorText: (e) => String(e) },
      { get: (t, k) => (k in t ? t[k] : quiet()) }),
    actions: new Proxy({
      renderRooms: () => {}, refreshSnapshot: async () => {},
      entityDelete: async (id) => { deleted.push(id); },
      wsCall: async (type) => (type === "padspan_ha/store_backup_list"
        ? { backups: [{ id: "b1", note: "Night", created_at: 0, store_count: 3, store_keys: ["padspan_ha.maps", "padspan_ha.model", "padspan_ha.settings"] }] }
        : {}),
      closeModal: () => {},
      // The panel's dialog (views/ask.js): the question is recorded and answered in turn.
      openModal: (title, body) => {
        asked.push(textOf(body));
        const want = answers.shift() === "no" ? "no" : "yes";
        const find = (n) => (n.getAttribute && n.getAttribute("data-ask") === want ? n : (n.children || []).map(find).find(Boolean));
        const btn = find(body);
        if (btn) Promise.resolve().then(() => btn.click());
      },
    }, { get: (t, k) => (k in t ? t[k] : quiet()) }),
    toast: () => {},
  };
  return { ctx, asked, deleted };
}
// The entity's own row: the smallest node that names it and holds a Delete button.
const deleteButtonFor = (root, id) => {
  const rows = all(root).filter((n) => n.localName === "div" && textOf(n).includes(id)
    && all(n).some((b) => b.localName === "button" && textOf(b) === "Delete"));
  const row = rows.sort((a, b) => all(a).length - all(b).length)[0];
  return row && all(row).find((b) => b.localName === "button" && textOf(b) === "Delete");
};

try {
  {
    const P = page(["yes", "yes"]);
    const root = M.render(P.ctx); await settle();
    const del = deleteButtonFor(root, "device_tracker.bermuda_phone");
    if (del) { del.click(); await settle(); }
    check("entity: another integration's asks twice, naming it and its owner, then deletes",
      [P.asked.length, /device_tracker\.bermuda_phone/.test(P.asked[0] || "") && /It belongs to Bermuda, not PadSpan/.test(P.asked[0] || ""),
        /Are you sure\?/.test(P.asked[1] || ""), P.deleted], [2, true, true, ["device_tracker.bermuda_phone"]]);
  }
  {
    const P = page(["yes", "no"]);
    const root = M.render(P.ctx); await settle();
    const del = deleteButtonFor(root, "device_tracker.bermuda_phone");
    if (del) { del.click(); await settle(); }
    check("entity: a No at the second question deletes nothing", [P.asked.length, P.deleted], [2, []]);
  }
  {
    const P = page(["yes"]);
    const root = M.render(P.ctx); await settle();
    const del = deleteButtonFor(root, "sensor.padspan_kitchen");
    if (del) { del.click(); await settle(); }
    check("entity: PadSpan's own asks once", [P.asked.length, P.deleted], [1, ["sensor.padspan_kitchen"]]);
  }
  {
    const P = page([]);
    const root = M.render(P.ctx); await settle();
    const restore = all(root).find((n) => n.localName === "button" && textOf(n) === "Restore…");
    if (restore) { restore.click(); await settle(); }
    const box = (v) => all(root).find((n) => n.localName === "input" && n.value === v);
    const fire = (cb, on) => { cb.checked = on; for (const f of (cb._listeners.change || []).slice()) f({ target: cb }); };
    const maps = box("padspan_ha.maps"), model = box("padspan_ha.model"), other = box("padspan_ha.settings");
    check("restore: the backup offers its stores, each ticked", [!!maps, !!model, !!other], [true, true, true]);
    if (maps && model && other) {
      fire(maps, false);
      const offTogether = [maps.checked, model.checked, other.checked];
      fire(model, true);
      const onTogether = [maps.checked, model.checked];
      fire(other, false);
      check("restore: Maps and Model tick together both ways, and nothing else follows",
        [offTogether, onTogether, [maps.checked, model.checked]], [[false, false, true], [true, true], [true, true]]);
    }
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
