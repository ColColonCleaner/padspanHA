// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The live floor's pan and zoom across a redraw (views/purelive.js MapViewport), RUN: the camera flies to a spot, the
// panel's full redraw detaches the view's container, and render() mounts the viewport again. The new mount draws the
// kept view at once; a first mount on a fresh page draws the whole map (T0389: "The pan/zoom of the view should not
// be affected by data loads.").
//
// usage: purelive_kept_view.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { install, flush } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: purelive_kept_view.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
globalThis.performance = { ...(globalThis.performance || {}), now: () => 0 };

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const any = (path) => new Proxy(() => document.createElement("span"), {
  get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : any(`${path}.${String(k)}`)),
});
const state = { view: "purelive", dataMode: "live", _dataModeKnown: true, settings: {}, roomTagMap: {},
  live: { snapshot: { objects: { list: [] } } }, model: { floors: [], areas: [] }, maps: { list: [] } };
const ctx = {
  hass: { states: {}, user: { is_admin: true } }, state,
  helpers: new Proxy({}, { get: (t, k) => (k in t ? t[k] : any(`helpers.${String(k)}`)) }),
  actions: new Proxy({}, { get: (t, k) => (k in t ? t[k] : any(`actions.${String(k)}`)) }),
  toast() {},
};
const all = (n, out = []) => { for (const c of n.children || []) { out.push(c); all(c, out); } return out; };
const transformOf = (root) => all(root).map(n => String((n.style && n.style.transform) || "")).find(s => s.startsWith("translate(")) || "";

try {
  const PL = await import(pathToFileURL(resolve(WWW, "views", "purelive.js")).href);
  let box = PL.render(ctx);
  document.body.appendChild(box);
  await flush(20);
  check("first mount: the whole map, with no transform drawn", transformOf(box), "");
  const cam = state._pureLiveCamera;
  check("first mount: the camera is there", !!(cam && typeof cam.flyTo === "function"), true);
  if (cam) {
    cam.flyTo(0, 0, { scale: 2, durationMs: 1 });
    await flush(20);
    const moved = transformOf(box);
    check("a fly moves the view", moved.includes("scale(2)"), true);
    // The panel's full redraw: the content is replaced, so the old container is off the page.
    document.body.replaceChildren();
    const again = PL.render(ctx);
    document.body.appendChild(again);
    await flush(20);
    check("a new mount after a redraw draws the kept view", [again !== box, transformOf(again)], [true, moved]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
