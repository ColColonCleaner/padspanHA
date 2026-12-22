// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Settings → Home Assistant and integrations → Ripple (views/settings.js _rippleCard), RUN: the Presence tab shows
// the card only when the server names Ripple's add-on (settings.ripple.addon); the switch is off by default, is
// disabled without that add-on and names the add-on the server gave; a change saves ripple_enabled, and a failed
// save puts the switch back (Projects T0389).
//
// usage: ripple_card.mjs <views-dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const VIEWS = process.argv[2];
if (!VIEWS) { console.error("usage: ripple_card.mjs <views-dir>"); process.exit(2); }
install(globalThis);

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v;
    else if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  if (!Array.isArray(children)) children = [children];
  for (const c of children) {
    if (c === null || c === undefined) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}
const noop = () => el("span");
const failures = [];
const cases = {};
const check = (name, ok, detail) => { if (cases[name] !== false) cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const tryCase = async (name, fn) => { try { await fn(); } catch (e) { check(name, false, String(e && e.stack || e)); } };
const all = (n, out = []) => { for (const c of n.children || []) { out.push(c); all(c, out); } return out; };
const tick = () => new Promise(r => globalThis._realSetTimeout(r, 0));

const S = await import(pathToFileURL(join(VIEWS, "settings.js")).href);

const ctxFor = (settings, save) => {
  const toasts = [];
  return {
    toasts,
    hass: { user: { is_admin: true }, states: {} },
    state: { view: "settings", complexity: "advanced", _settingsTab: "presence", model: { floors: [], areas: [] }, settings },
    helpers: new Proxy({ el, esc: (s) => String(s), roomColor: () => "#52b788", helpBtn: noop, errorText: (e) => String(e) },
      { get: (t, k) => (k in t ? t[k] : noop) }),
    actions: new Proxy({ wsCall: async () => ({}), settingsSet: save || (async () => ({})), renderRooms() {}, renderNav() {} },
      { get: (t, k) => (k in t ? t[k] : () => {}) }),
    toast(msg, bad) { toasts.push({ msg: String(msg), bad: !!bad }); },
  };
};
const toggleIn = (root) => all(root).find(n => n.getAttribute && n.getAttribute("id") === "rippleToggle");
const change = async (box) => { for (const f of (box._listeners.change || []).slice()) await f({ target: box }); await tick(); };

await tryCase("shown: only when the server names Ripple's add-on", async () => {
  const name = "shown: only when the server names Ripple's add-on";
  check(name, !toggleIn(S.render(ctxFor({ tier: "pro", advanced_extra_tabs: [] }))), "a card with no ripple in the settings");
  check(name, !toggleIn(S.render(ctxFor({ tier: "pro", advanced_extra_tabs: [], ripple: {} }))), "a card with no add-on named");
  check(name, !!toggleIn(S.render(ctxFor({ tier: "pro", advanced_extra_tabs: [], ripple: { addon: "insights" } }))), "no card with the add-on named");
});

await tryCase("gate: off by default, disabled without the add-on the server named", async () => {
  const name = "gate: off by default, disabled without the add-on the server named";
  const free = S._rippleCard(ctxFor({}), el, { tier: "free", ripple: { addon: "lighting" } });
  const box = toggleIn(free);
  check(name, box && box.checked === false && box.disabled === true, box && { checked: box.checked, disabled: box.disabled });
  const said = free.textContent;
  check(name, said.includes("Advanced smart lighting") && !said.includes("Presence insights"), said);
  const held = toggleIn(S._rippleCard(ctxFor({}), el, { tier: "free", addons_licensed: ["lighting"], ripple: { addon: "lighting" } }));
  check(name, held && held.disabled === false, "the add-on the server named does not open the switch");
  const other = toggleIn(S._rippleCard(ctxFor({}), el, { tier: "free", addons_licensed: ["insights"], ripple: { addon: "lighting" } }));
  check(name, other && other.disabled === true, "another add-on opens the switch");
  const pro = S._rippleCard(ctxFor({}), el, { tier: "pro", ripple_enabled: true, ripple: { addon: "lighting" } });
  check(name, toggleIn(pro).disabled === false && toggleIn(pro).checked === true && !pro.textContent.includes("Needs "), pro.textContent);
});

await tryCase("save: a change saves ripple_enabled, a failed save puts the switch back", async () => {
  const name = "save: a change saves ripple_enabled, a failed save puts the switch back";
  const sent = [];
  const ctx = ctxFor({}, async (data) => { sent.push(data); return {}; });
  const box = toggleIn(S._rippleCard(ctx, el, { tier: "pro", ripple: { addon: "insights" } }));
  box.checked = true;
  await change(box);
  check(name, sent.length === 1 && JSON.stringify(sent[0]) === JSON.stringify({ ripple_enabled: true }), sent);
  check(name, box.checked === true && ctx.toasts.length === 1 && !ctx.toasts[0].bad, ctx.toasts);
  const bad = ctxFor({}, async () => { throw new Error("no"); });
  const box2 = toggleIn(S._rippleCard(bad, el, { tier: "pro", ripple: { addon: "insights" } }));
  box2.checked = true;
  await change(box2);
  check(name, box2.checked === false && bad.toasts.length === 1 && bad.toasts[0].bad, { checked: box2.checked, toasts: bad.toasts });
});

// Settings → Enhanced security: off unless the setting is really true, its switch pressed only by an administrator,
// and a press saves the other state.
await tryCase("security: off unless really on, an administrator's switch, a press saves the other state", async () => {
  const name = "security: off unless really on, an administrator's switch, a press saves the other state";
  const card = (settings, admin, save) => {
    const ctx = ctxFor({ tier: "pro", advanced_extra_tabs: [], ...settings }, save);
    ctx.hass.user.is_admin = admin;
    const root = S.render(ctx);
    const head = all(root).find(n => n.className === "h2" && n.textContent === "Enhanced security");
    const box = head && head.parentNode;
    return { ctx, box, btn: box && all(box).find(n => n.localName === "button") };
  };
  const sent = [];
  const on = card({ enhanced_security: true }, true, async (d) => { sent.push(d); return {}; });
  check(name, !!on.btn && on.btn.textContent === "On" && !on.btn.disabled, on.btn && [on.btn.textContent, on.btn.disabled]);
  const truthy = card({ enhanced_security: "yes" }, true);
  check(name, truthy.btn && truthy.btn.textContent === "Off", truthy.btn && truthy.btn.textContent);
  const user = card({ enhanced_security: false }, false);
  check(name, user.btn && user.btn.disabled === true, user.btn && user.btn.disabled);
  for (const f of (on.btn._listeners.click || []).slice()) await f({});
  check(name, JSON.stringify(sent) === JSON.stringify([{ enhanced_security: false }]), sent);
  check(name, /can still view and use PadSpan/.test(on.box.textContent) && /More protections will be added here over time/.test(on.box.textContent),
    on.box.textContent.slice(0, 300));
});

// Settings → Features → Forensics: a Pro key's licence line, never for an add-on key (the add-on's own gate is
// addonAllowed), T0389.
await tryCase("forensics: the licence line for a Pro key, none for an add-on key", async () => {
  const name = "forensics: the licence line for a Pro key, none for an add-on key";
  const line = (settings) => {
    const ctx = ctxFor({ advanced_extra_tabs: [], ...settings });
    ctx.state._settingsTab = "features";
    const card = all(S.render(ctx)).find((n) => n.getAttribute && n.getAttribute("data-focus-part") === "forensics");
    return /PadSpan Pro licensed|PadSpan Pro licence expired/.test((card && card.textContent) || "");
  };
  check(name, line({ tier: "pro", pro_has_key: true, pro_active: true, pro_days_left: 300 }) === true, "no licence line for a Pro key");
  check(name, line({ tier: "free", pro_has_key: true, addon_key: true, license_addons: ["forensics"], addons_licensed: ["forensics"] }) === false,
    "an add-on key was called a Pro licence");
});

// Settings → Presence → Tell a person, with the phones: its switch only where the backend says the licence has it
// (settings.tell_allowed, never a rung named here), and its voice and quiet hours saved as chosen (T0389).
await tryCase("tell: the backend's answer opens the switch; the voice and quiet hours save", async () => {
  const name = "tell: the backend's answer opens the switch; the voice and quiet hours save";
  const sent = [];
  const card = (settings) => {
    const ctx = ctxFor({ advanced_extra_tabs: [], ...settings }, async (p) => { sent.push(p); return {}; });
    ctx.hass.states = { "tts.home_assistant_cloud": { state: "ok", attributes: { friendly_name: "Cloud" } } };
    return all(S.render(ctx)).find((n) => n.getAttribute && n.getAttribute("data-focus-part") === "tell");
  };
  const fire = async (n) => { for (const f of (n._listeners.change || []).slice()) await f({ target: n }); };
  const closed = card({ tier: "pro", tell_allowed: false, tell_enabled: true });
  const box0 = closed && all(closed).find((n) => n.localName === "input" && n.getAttribute("type") === "checkbox");
  check(name, box0 && box0.disabled === true && box0.checked === false, box0 && [box0.disabled, box0.checked]);
  const open = card({ tier: "free", tell_allowed: true, tell_enabled: false });
  const box1 = open && all(open).find((n) => n.localName === "input" && n.getAttribute("type") === "checkbox");
  check(name, box1 && box1.disabled === false, box1 && box1.disabled);
  const voice = all(open).find((n) => n.localName === "select");
  voice.value = "tts.home_assistant_cloud";
  await fire(voice);
  const [from, to] = all(open).filter((n) => n.localName === "input" && n.getAttribute("type") === "time");
  from.value = "22:00";
  await fire(from);
  const half = sent.length;
  to.value = "07:00";
  await fire(to);
  check(name, JSON.stringify(sent) === JSON.stringify([{ tell_tts_entity: "tts.home_assistant_cloud" }, { tell_quiet: "22:00-07:00" }]) && half === 1, sent);
});

console.log(JSON.stringify({ cases, failures }));
