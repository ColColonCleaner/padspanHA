// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The address follows the panel (panel.js _addressPage, _syncAddress and
// _addressPop, T0389): a new page is a new history entry, the first write
// replaces the entry, Back opens the page that the address names, and a page
// outside the panel's own path is left alone.
//
// usage: panel_address.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { readFileSync } from "node:fs";
import { join } from "node:path";

const WWW = process.argv[2];
const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
const method = (name) => {
  const a = src.indexOf(`\n  ${name}(){`);
  const b = src.indexOf("\n  }\n", a);
  if (a < 0 || b < 0) throw new Error(`panel.js has no ${name}`);
  return src.slice(a, b + 4);
};
const body = method("_addressPage") + method("_syncAddress") + method("_addressPop");

// A browser stand-in: an address, a history list and its index.
const web = { entries: [], at: -1 };
const loc = { href: "", get pathname() { return new URL(this.href).pathname; }, get search() { return new URL(this.href).search; } };
const go = (url) => { loc.href = new URL(url, "https://ha.example").href; };
const history = {
  get state() { return web.entries[web.at].state; },
  pushState(state, _t, url) { web.entries = web.entries.slice(0, web.at + 1); web.entries.push({ state, url }); web.at++; go(url); },
  replaceState(state, _t, url) { web.entries[web.at] = { state, url }; go(url); },
  back() { web.at--; go(web.entries[web.at].url); },
};
const window = { location: loc, history };
const _VIEW_PATHS = { overview: 1, maps: 1, calibration: 1, settings: 1 };
const Panel = new Function("window", "history", "_VIEW_PATHS", `return class { ${body} };`)(window, history, _VIEW_PATHS);

const start = (url, state = { from: "/lovelace/0" }) => { web.entries = [{ state, url }]; web.at = 0; go(url); };
const panel = () => {
  const p = new Panel();
  p.isConnected = true;
  p.route = { prefix: "/padspan-ha", path: "" };
  p.state = { view: "overview", mapsTab: "library", _calib: { tab: "results" }, _settingsTab: "appearance" };
  p.opened = [];
  p._openCountedView = function (v) { this.state.view = v; this.opened.push(v); this._syncAddress(); };
  return p;
};

start("/padspan-ha");
let p = panel();
p._syncAddress();
check("the first write replaces the entry", [web.entries.length, loc.search], [1, "?view=overview"]);
check("the entry keeps Home Assistant's state", history.state, { from: "/lovelace/0" });
p._syncAddress();
check("the same page writes nothing", web.entries.length, 1);

p.state.view = "maps";
p.state.mapsTab = "layout";
p._syncAddress();
check("a new page is a new entry with its tab", [web.entries.length, loc.search], [2, "?view=maps&tab=layout"]);
p.state.mapsTab = "edit";
p._syncAddress();
check("a new tab is a new entry", [web.entries.length, loc.search], [3, "?view=maps&tab=edit"]);

history.back();
p._addressPop();
check("Back opens the page that the address names", [p.state.view, p.state.mapsTab, p.opened], ["maps", "layout", ["maps"]]);
check("Back writes no entry", [web.entries.length, web.at, loc.search], [3, 1, "?view=maps&tab=layout"]);

history.back();
p._addressPop();
check("Back to the first page", [p.state.view, loc.search], ["overview", "?view=overview"]);

start("/padspan-ha?view=calibration&tab=tune");
p = panel();
p.state.view = "calibration";
p.state._calib.tab = "tune";
p._syncAddress();
check("a page that the address already names writes nothing", web.entries.length, 1);
p.state._calib.tab = "model";
p._syncAddress();
check("Calibration's tab is in the address", loc.search, "?view=calibration&tab=model");

start("/padspan-ha?view=follow&follow=keys&kiosk=1");
p = panel();
p.state.view = "settings";
p._syncAddress();
check("a one-time link parameter goes and kiosk=1 stays", loc.search, "?view=settings&tab=appearance&kiosk=1");

start("/lovelace/0");
p = panel();
p.state.view = "maps";
p._syncAddress();
p._addressPop();
check("another panel's address is left alone", [web.entries.length, loc.search, p.opened], [1, "", []]);

start("/padspan-ha?view=nosuchview");
p = panel();
p._addressPop();
check("an unknown view opens nothing", p.opened, []);

console.log(JSON.stringify({ cases, failures }));
