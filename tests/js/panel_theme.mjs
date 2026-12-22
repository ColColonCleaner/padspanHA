// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The panel's theme (panel.js _applyTheme, _sunLook, _addon, _fetchSettings), RUN: lifted from the shipped panel.js
// with the real views/editions.js and a stand-in for views/day_theme.js. Day and the Graphite, Ocean and Dusk palettes
// are PadSpan Pro's or the Looks pack's; Light (the inversion) and High contrast are everyone's; Pure Live is never
// repainted; every settings read applies the skin and the theme (T0389).
//
// usage: panel_theme.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: panel_theme.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
const block = (head) => {
  const a = src.indexOf(head);
  if (a < 0) throw new Error(`panel.js has no ${head.trim()}`);
  let depth = 0;
  for (let j = src.indexOf("{", a); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && !--depth) return src.slice(a, j + 1);
  }
  throw new Error(`unbalanced braces in ${head.trim()}`);
};

try {
  const EDITIONS = await import(pathToFileURL(join(WWW, "views", "editions.js")).href);
  const attached = [];
  const DAY = { dayColor: "day-color", paletteColor: (p) => `${p}-color`,
    attachDayTheme: (root, opts) => { attached.push(opts); return () => {}; } };
  globalThis.fetch = async () => ({ ok: true, text: async () => "" });
  const T = new Function("EDITIONS", "DAY_THEME", "BUILD_ID",
    `return class T {${["  async _applyTheme(){", "  _sunLook(pro){", "  _addon(name){", "  async _fetchSettings(){"].map(block).join("\n")}}`)
    (EDITIONS, DAY, "test");

  const panel = (settings, { view = "overview", sun = null } = {}) => {
    attached.length = 0;
    const host = document.createElement("div");
    const p = new T();
    p._takeServerFollows = () => {};            // upstream's follow merge, which _fetchSettings calls; not this test's business
    const content = document.createElement("div");
    content.setAttribute("id", "content");
    Object.assign(p, {
      state: { settings, view }, _hass: sun ? { states: { "sun.sun": { state: sun } } } : { states: {} },
      style: host.style, setAttribute: (k, v) => host.setAttribute(k, v), removeAttribute: (k) => host.removeAttribute(k),
      shadowRoot: { querySelectorAll: () => [], querySelector: (q) => (q === "#content" ? content : null) },
    });
    return { p, host, content };
  };
  const look = async (settings, opts) => {
    const { p, host } = panel(settings, opts);
    await p._applyTheme();
    return [host.getAttribute("data-theme"), host.getAttribute("data-invert") !== null, host.style.filter || ""];
  };

  check("theme: Day is Pro's", [await look({ tier: "pro", day_theme: true }), attached[0] && attached[0].color], [["day", false, ""], "day-color"]);
  check("theme: Day without Pro or the Looks pack is Night", await look({ tier: "free", day_theme: true }), [null, false, ""]);
  check("theme: the Looks pack alone gives Day", (await look({ tier: "free", addons_licensed: ["looks"], day_theme: true }))[0], "day");
  check("theme: Ocean is Pro's, Night without it", [await look({ tier: "pro", theme_palette: "ocean" }), await look({ tier: "free", theme_palette: "ocean" })],
    [["ocean", false, ""], [null, false, ""]]);
  check("theme: High contrast is everyone's", (await look({ tier: "free", theme_palette: "contrast" }))[0], "contrast");
  check("theme: Light is everyone's, the inversion", await look({ tier: "free", light_theme: true }), [null, true, "invert(1) hue-rotate(180deg)"]);
  check("theme: Day wins over Light", (await look({ tier: "pro", day_theme: true, light_theme: true })).slice(0, 2), ["day", false]);
  {
    const { p, content } = panel({ tier: "pro", day_theme: true }, { view: "purelive" });
    await p._applyTheme();
    const inside = document.createElement("span");
    content.appendChild(inside);
    const frozen = attached[0] ? attached[0].frozen : () => null;
    const onPureLive = frozen(inside);                              // Pure Live's own content
    const elsewhere = frozen(document.createElement("span"));       // a node outside the content
    p.state.view = "overview";
    const otherView = frozen(inside);                               // the same node on another view
    check("theme: Pure Live is never repainted", [onPureLive, elsewhere, otherView], [true, false, false]);
  }
  check("theme: Follow the sun gives Day by day with Pro, Light without", [(await look({ tier: "pro", theme_follow_sun: true }, { sun: "above_horizon" }))[0],
    (await look({ tier: "free", theme_follow_sun: true }, { sun: "above_horizon" }))[1]], ["day", true]);
  {
    const { p } = panel({});
    const applied = [];
    Object.assign(p, { _callWS: async () => ({ settings: { tier: "pro", theme_palette: "dusk" } }), _applySkin: () => applied.push("skin"),
      _applyTheme: () => applied.push("theme"), _applyDataMode: () => {}, _telemetryFlush: () => {}, _renderNav: () => {} });
    await p._fetchSettings();
    check("settings read: every read applies the skin and the theme", applied, ["skin", "theme"]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
