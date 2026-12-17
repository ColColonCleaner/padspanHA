// Health's line for the live poll's kept failure (panel.js _notePollError): drawn while polls fail in a row, with the
// count, the last error's message and where it came from; no line after a good poll, or with no error kept (T0389).
//
// usage: health_poll_failure.mjs <repo root>
// prints one JSON line: { name: true or false }
import { pathToFileURL } from "node:url";
const ROOT = process.argv[2];
const { install } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
const H = await import(pathToFileURL(ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/health.js").href);
function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v; else if (k === "style") n.setAttribute("style", v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  if (!Array.isArray(children)) children = [children];
  for (const c of children) { if (c == null) continue; if (typeof c === "string" || typeof c === "number") n.appendChild(document.createTextNode(String(c))); else n.appendChild(c); }
  return n;
}
const all = (n, out = []) => { for (const c of (n && n.children) || []) { out.push(c); all(c, out); } return out; };
function draw(timing) {
  const recorder = () => new Proxy(() => document.createElement("span"), { get: (t, k) => k === "then" ? undefined : recorder() });
  const state = { view: "health", version: "0.38.165", buildId: "b", dataMode: "live", timing,
    live: { snapshot: { rooms: [], tags: [], radios: [], ble: { radios: [], diag: { ok: true } } } } };
  const helpers = new Proxy({ el, helpBtn: () => el("button", {}, "?"), radioShortId: s => s }, { get: (t, k) => k in t ? t[k] : recorder() });
  const actions = new Proxy({ wsCall: () => new Promise(() => {}) }, { get: (t, k) => k in t ? t[k] : recorder() });
  const root = H.render({ state, helpers, actions, toast: () => {} });
  return all(root).filter(n => n.getAttribute && n.getAttribute("data-poll-error") !== null).map(n => n.textContent);
}
const failing = draw({ lastRefreshMs: 5, pollFailStreak: 3, lastPollError: { message: "Connection lost", where: "padspan_ha/snapshot" } });
const noWhere = draw({ lastRefreshMs: 5, pollFailStreak: 1, lastPollError: { message: "boom" } });
const recovered = draw({ lastRefreshMs: 5, pollFailStreak: 0, lastPollError: { message: "Connection lost", where: "padspan_ha/snapshot" } });
const nothingKept = draw({ lastRefreshMs: 5, pollFailStreak: 2, lastPollError: null });
console.log(JSON.stringify({
  shown: failing.length === 1 && failing[0] === "The live poll failed 3 times in a row. Last error: Connection lost (padspan_ha/snapshot)",
  where_unknown: noWhere.length === 1 && noWhere[0].endsWith("Last error: boom (?)"),
  gone_after_a_good_poll: recovered.length === 0,
  none_without_an_error: nothingKept.length === 0,
}));
