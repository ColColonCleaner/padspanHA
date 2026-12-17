// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The Wi-Fi coverage tab follows UniFi Utopia's answer (panel.js _wifiProbe, _getVisibleTabs, _keepsLinkedView,
// _addon), RUN: lifted from the shipped panel.js with its MENU and the real views/editions.js. The probe asks
// UniFi Utopia once in ten minutes, only on a live house, never on a wall screen and never without PadSpan Pro or
// the Wi-Fi coverage add-on; its answer puts the tab in the menu; a ?view=wifi link stays only with the add-on
// (T0389).
//
// usage: wifi_tab.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: wifi_tab.mjs <www/padspan-ha dir>"); process.exit(2); }

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
// A method from its first line to its own closing brace.
const method = (head) => {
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
  const menuAt = src.indexOf("const MENU = [");
  const menu = src.slice(menuAt, src.indexOf("\n];", menuAt) + 3);
  const EDITIONS = await import(pathToFileURL(join(WWW, "views", "editions.js")).href);
  const body = ["  _getVisibleTabs(){", "  _keepsLinkedView(view){", "  _addon(name){", "  _wifiProbe(){"].map(method).join("\n");
  const P = new Function("EDITIONS", "t", `${menu}\nreturn class P {${body}}`)(EDITIONS, (s) => s);

  const panel = (state, answer) => {
    const p = new P();
    const asked = [];
    let navs = 0;
    p.state = { dataMode: "live", kioskMode: false, settings: { tier: "pro" }, ...state };
    p._callWS = (msg) => { asked.push(msg.type); return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer); };
    p._renderNav = () => { navs++; };
    p._setupInMenu = () => true;
    return { p, asked, navs: () => navs };
  };
  const settle = () => new Promise((r) => setImmediate(r));

  {
    const { p, asked, navs } = panel({}, { version: 1 });
    check("menu: no Wi-Fi tab before UniFi Utopia answers", p._getVisibleTabs().has("wifi"), false);
    p._wifiProbe(); await settle();
    check("probe: a live house with Pro asks UniFi Utopia, and its answer puts the tab in the menu",
      [asked, p.state._wifiSurveyOn, navs(), p._getVisibleTabs().has("wifi")], [["unifi_utopia/wifi_heatmap"], true, 1, true]);
  }
  {
    const { p, asked } = panel({}, null);
    p._wifiProbe(); await settle();
    p._wifiProbe(); await settle();
    check("probe: no answer keeps the tab out, and it asks again only after ten minutes",
      [asked.length, !!p.state._wifiSurveyOn, p._getVisibleTabs().has("wifi")], [1, false, false]);
  }
  for (const [name, state] of [["in Sample mode", { dataMode: "sample" }], ["on a wall screen", { kioskMode: true }],
    ["without Pro or the add-on", { settings: { tier: "free" } }]]) {
    const { p, asked } = panel(state, { version: 1 });
    p._wifiProbe(); await settle();
    check(`probe: never asked ${name}`, asked, []);
  }
  {
    // The survey answered while the house had Pro, and the licence lapsed since: the tab goes.
    const { p } = panel({ settings: { tier: "free" }, _wifiSurveyOn: true });
    check("menu: a survey that answered gives no tab without Pro or the add-on", p._getVisibleTabs().has("wifi"), false);
  }
  {
    const { p } = panel({ settings: { tier: "free", addons_licensed: ["wifi"] } }, { version: 1 });
    p._wifiProbe(); await settle();
    check("menu: the Wi-Fi coverage add-on alone gives the tab", p._getVisibleTabs().has("wifi"), true);
  }
  {
    const linked = (settings) => { const { p } = panel({ settings }); p._urlPinnedView = "wifi"; p._settingsLoaded = true; return p._keepsLinkedView("wifi"); };
    check("link: a ?view=wifi link stays with the add-on, never without it",
      [linked({ tier: "free", addons_licensed: ["wifi"] }), linked({ tier: "free" })], [true, false]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
