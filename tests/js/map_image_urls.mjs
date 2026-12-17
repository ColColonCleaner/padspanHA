// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The floor plan's picture link (panel.js mapImageUrl, _getMapsList, _renewMapImageUrls), RUN: lifted from the
// shipped panel.js with the module's link store. The helper hands out the backend's signed link and builds none; the
// map list sets the links; a renewal with only new signatures swaps them in; a changed picture reads the map list
// again, outside Mapping, and inside Mapping (mid-edit) keeps the changed picture's old link and takes the others'
// new signatures (T0389; issue #62).
//
// usage: map_image_urls.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: map_image_urls.mjs <www/padspan-ha dir>"); process.exit(2); }

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`panel.js has no ${from}`);
  return src.slice(a, b);
};
// The next method after _getMapsList ends the lift: a line indented two spaces that starts a method.
const nextMethod = (from) => {
  const re = /\n  (?:async )?_?[A-Za-z]+\([^)]*\)\s*\{/g;
  re.lastIndex = src.indexOf(from) + from.length;
  const m = re.exec(src);
  return m ? m.index : -1;
};

try {
  const store = cut("let _mapImageUrls = {};", "\n}\n") + "\n}\n";
  const renewAt = src.indexOf("  async _renewMapImageUrls(){");
  const listEnd = nextMethod("  async _getMapsList(retry = true){");
  const methods = src.slice(renewAt, listEnd);
  const M = new Function(`${store}\nclass H {${methods}}\nreturn { H, mapImageUrl, links: () => _mapImageUrls };`)();

  const host = (view, answers) => {
    const p = new M.H();
    const asked = [], renders = [];
    p.state = { view, maps: { list: [] }, activeMapId: null };
    p._houseGen = 1;
    p._callWS = async (msg) => { asked.push(msg.type); return answers[msg.type]; };
    p._scheduleRender = (fromPoll) => renders.push(fromPoll);
    return new Proxy(p, { get: (o, k) => (k in o ? o[k] : (typeof k === "string" && k.startsWith("_") ? () => {} : undefined)) });
  };
  const PLAN = (id) => ({ id, name: id, image: { filename: `${id}.png` } });

  // The map list sets the links; the helper hands them out and builds none.
  let p = host("overview", { "padspan_ha/maps_list": { maps: [PLAN("m1"), { id: "m2", name: "No picture" }],
    image_urls: { m1: "/api/padspan_ha/map_image/m1?v=a&authSig=s1", m2: "/x?v=b&authSig=s1" } } });
  await p._getMapsList(false);
  check("list: the helper hands out the backend's signed link", M.mapImageUrl(PLAN("m1")), "/api/padspan_ha/map_image/m1?v=a&authSig=s1");
  check("list: a plan with no picture has no link", M.mapImageUrl({ id: "m2", image: {} }), null);
  check("list: a plan the backend sent no link for has none", M.mapImageUrl(PLAN("m9")), null);

  // Only the signatures changed (a restart): swapped in, and a page outside Mapping is drawn again.
  p = host("overview", { "padspan_ha/maps_image_urls": { image_urls: { m1: "/api/padspan_ha/map_image/m1?v=a&authSig=s2", m2: "/x?v=b&authSig=s2" } } });
  const asked1 = [];
  p._callWS = async (msg) => { asked1.push(msg.type); return { image_urls: { m1: "/api/padspan_ha/map_image/m1?v=a&authSig=s2", m2: "/x?v=b&authSig=s2" } }; };
  await p._renewMapImageUrls();
  check("renew: new signatures are swapped in, with no list read", [M.links().m1, asked1], ["/api/padspan_ha/map_image/m1?v=a&authSig=s2", ["padspan_ha/maps_image_urls"]]);

  // A changed picture outside Mapping: the map list is read again, so the size and the picture match (#62).
  const asked2 = [];
  p = host("overview", {});
  p._callWS = async (msg) => {
    asked2.push(msg.type);
    return msg.type === "padspan_ha/maps_image_urls"
      ? { image_urls: { m1: "/api/padspan_ha/map_image/m1?v=NEW&authSig=s3", m2: "/x?v=b&authSig=s3" } }
      : { maps: [PLAN("m1")], image_urls: { m1: "/api/padspan_ha/map_image/m1?v=NEW&authSig=s3", m2: "/x?v=b&authSig=s3" } };
  };
  await p._renewMapImageUrls();
  check("renew: a changed picture outside Mapping reads the map list again", [asked2, M.links().m1],
    [["padspan_ha/maps_image_urls", "padspan_ha/maps_list"], "/api/padspan_ha/map_image/m1?v=NEW&authSig=s3"]);

  // Mid-edit in Mapping: the changed picture keeps its old link until the list is read; the other takes its new one.
  const asked3 = [];
  p = host("maps", {});
  p._callWS = async (msg) => { asked3.push(msg.type); return { image_urls: { m1: "/api/padspan_ha/map_image/m1?v=NEWER&authSig=s4", m2: "/x?v=b&authSig=s4" } }; };
  await p._renewMapImageUrls();
  check("renew: mid-edit, the changed picture waits and the other takes its new signature", [asked3, M.links()],
    [["padspan_ha/maps_image_urls"], { m1: "/api/padspan_ha/map_image/m1?v=NEW&authSig=s3", m2: "/x?v=b&authSig=s4" }]);
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
