// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The stale-build check (panel.js _checkBuild, _refreshAll, _pollTick), RUN: lifted from the shipped panel.js with its
// staleBuildAction and wallScreen. Each full refresh checks the build after reading the version; a screen that never
// refreshes checks every ten minutes from the poll; a wall screen (?kiosk=1 at once, a full-screen window after two
// untouched minutes) reloads onto the new build; an open dialog holds the reload only while somebody is there, and a
// drag or Mapping's editing tabs hold it even when idle (T0389).
//
// usage: check_build.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: check_build.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
// staleBuildAction and wallScreen live in views/wall_mode.js, which the panel imports: their text is read from there.
const wallSrc = readFileSync(join(WWW, "views", "wall_mode.js"), "utf-8").replace(/\r\n/g, "\n");
const block = (head, from = head.startsWith("function ") ? wallSrc : src) => {
  const src = from;
  const a = src.indexOf(head);
  if (a < 0) throw new Error(`panel.js has no ${head.trim()}`);
  let depth = 0;
  for (let j = src.indexOf("{", a); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && !--depth) return src.slice(a, j + 1);
  }
  throw new Error(`unbalanced braces in ${head.trim()}`);
};
// Each panel method this case does not name answers as an async no-op.
const quiet = (o) => new Proxy(o, { get: (t, k) => (k in t ? t[k] : (typeof k === "string" && k.startsWith("_") ? async () => {} : undefined)) });

try {
  const OLD = "20000101T000000Z", NEW = "29990101T000000Z";
  let idle = false;
  const reloads = [];
  const kept = new Map();
  globalThis.sessionStorage = { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => kept.set(k, String(v)) };
  globalThis.location = { reload: () => reloads.push("reload") };
  // BUILD_ID: the digest in the page's own URL (build_info.ASSET_ID), here the release's with a digest of "a".
  const PAGE_ASSET = `${OLD}-aaaaaaaaaa`;
  const C = new Function("RELEASE_BUILD_ID", "BUILD_ID", "APP_VERSION", "t", "untouchedFor",
    `${block("function staleBuildAction(")}\n${block("function wallScreen(")}\nreturn class C {${block("  _checkBuild(){")}\n${block("  async _refreshAll(")}}`)
    (OLD, PAGE_ASSET, "0.0.1", (s, v) => String(s).replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? String(v[k]) : m)), () => idle);

  const screen = (full) => { Object.assign(globalThis, { innerWidth: full ? 1920 : 1280, innerHeight: full ? 1080 : 900, screen: { width: 1920, height: 1080 } }); };
  const page = (state, { modalOpen = false } = {}) => {
    kept.clear(); reloads.length = 0;
    const p = new C();
    const bar = document.createElement("div");
    bar.classList.add("hidden");
    const modal = document.createElement("div");
    if (!modalOpen) modal.classList.add("hidden");
    let closed = 0;
    Object.assign(p, { state: { versionInfo: { build_id: NEW, version: "9.9.9" }, kioskMode: false, maps: {}, ...state },
      $: (sel) => (sel === "#staleBuild" ? bar : null), $modal: modal, _closeModal: () => { closed++; } });
    return { p, bar, closed: () => closed };
  };
  const run = (opts, state, modal) => { idle = opts.idle; screen(opts.full); const g = page(state, { modalOpen: modal }); g.p._checkBuild();
    return { reloaded: reloads.length === 1, closed: g.closed(), bar: !g.bar.classList.contains("hidden") }; };

  check("wall: ?kiosk=1 reloads onto the new build at once", run({ idle: false, full: false }, { kioskMode: true }), { reloaded: true, closed: 1, bar: false });
  check("wall: a full-screen window reloads after two untouched minutes", run({ idle: true, full: true }, {}), { reloaded: true, closed: 1, bar: false });
  check("wall: a full-screen window in use shows the bar and does not reload", run({ idle: false, full: true }, {}), { reloaded: false, closed: 0, bar: true });
  check("wall: a normal window shows the bar only", run({ idle: true, full: false }, {}), { reloaded: false, closed: 0, bar: true });
  check("dialog: an open dialog with somebody there holds the reload", run({ idle: false, full: false }, { kioskMode: true }, true), { reloaded: false, closed: 0, bar: true });
  check("dialog: an open dialog left two minutes is closed and the page reloads", run({ idle: true, full: false }, { kioskMode: true }, true), { reloaded: true, closed: 1, bar: false });
  check("dialog: Mapping's Edit tab holds the reload even when idle", run({ idle: true, full: false }, { kioskMode: true, view: "maps", mapsTab: "edit" }), { reloaded: false, closed: 0, bar: true });
  check("dialog: a drag holds the reload even when idle", run({ idle: true, full: false }, { kioskMode: true, _calibTune: { _dragging: true } }), { reloaded: false, closed: 0, bar: true });
  check("same build: no bar, no reload", run({ idle: true, full: true }, { kioskMode: true, versionInfo: { build_id: OLD, version: "0.0.1" } }), { reloaded: false, closed: 0, bar: false });
  check("same build and files: no bar, no reload", run({ idle: true, full: true }, { kioskMode: true, versionInfo: { build_id: OLD, asset_id: PAGE_ASSET, version: "0.0.1" } }), { reloaded: false, closed: 0, bar: false });

  // A fork commit: the same release, other files (T0389). A wall screen reloads once, remembering the files' digest;
  // a normal window shows the bar that says the files changed.
  {
    const files = { build_id: OLD, asset_id: `${OLD}-bbbbbbbbbb`, version: "0.0.1" };
    check("files: ?kiosk=1 reloads onto the new files", run({ idle: false, full: false }, { kioskMode: true, versionInfo: files }), { reloaded: true, closed: 1, bar: false });
    check("files: the reload is remembered by the files' digest", kept.get("padspan_reloaded_for"), files.asset_id);
    idle = true; screen(false);
    const g = page({ versionInfo: files });
    g.p._checkBuild();
    check("files: a normal window shows the bar about the files", g.bar.textContent.startsWith("PadSpan's files were updated."), true);
    kept.set("padspan_reloaded_for", files.asset_id);
    const again = new C();
    reloads.length = 0;
    Object.assign(again, { state: { versionInfo: files, kioskMode: true, maps: {} }, $: () => document.createElement("div"),
      $modal: g.p.$modal, _closeModal: () => {} });
    again._checkBuild();
    check("files: a screen that reloaded for these files does not reload again", reloads.length, 0);
  }

  // A full refresh checks the build once, after it has read the version.
  {
    const order = [];
    const p = quiet(new C());
    Object.assign(p, { _hass: {}, state: { timing: {} }, _sampleGateOn: () => false, _recomputeDerived: () => {}, _updateBadges: () => {},
      _scheduleRender: () => {}, _getVersionInfo: async () => { await null; order.push("version"); }, _checkBuild: () => order.push("check") });
    await p._refreshAll();
    check("refresh: each full refresh checks the build once, after reading the version", order, ["version", "check"]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
