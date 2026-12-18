// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Live Aboard's model files (views/obj_model.js), run for real (Projects T0389 A225).
//
//   obj      triangles from each face, every corner form, negative indices, a polygon's fan, the groups by
//            material, the material files, normals only when every face has them, uvs when any face has them
//   mtl      the colour, the opacity from d or Tr, the shininess, a picture's file name after its options
//   paths    a reference resolved in its folder, kept inside the library
//
// usage: obj_model.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { pathToFileURL } from "node:url";
import { join } from "node:path";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: obj_model.mjs <www/padspan-ha dir>"); process.exit(2); }
const O = await import(pathToFileURL(join(WWW, "views", "obj_model.js")).href);

const failures = [];
const cases = {};
const check = (name, ok, detail) => { cases[name] = (cases[name] ?? true) && !!ok; if (!ok) failures.push({ name, detail: detail ?? null }); };
const tryCase = (name, fn) => { try { fn(); } catch (e) { check(name, false, String(e && e.stack || e).slice(0, 900)); } };
const arr = (a) => (a ? Array.from(a, (x) => Math.round(x * 1000) / 1000) : null);

tryCase("obj: a quad is two triangles with its normals and uvs", () => {
  const m = O.parseObj(["# a quad", "mtllib quad.mtl", "v 0 0 0", "v 1 0 0", "v 1 1 0", "v 0 1 0", "vt 0 0", "vt 1 0", "vt 1 1", "vt 0 1",
    "vn 0 0 1", "usemtl white", "f 1/1/1 2/2/1 3/3/1 4/4/1"].join("\n"));
  check("obj: a quad is two triangles with its normals and uvs",
    JSON.stringify(arr(m.positions)) === JSON.stringify([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0])
    && JSON.stringify(arr(m.uvs)) === JSON.stringify([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1])
    && m.normals && m.normals.length === 18 && m.normals[2] === 1
    && JSON.stringify(m.groups) === JSON.stringify([{ material: "white", start: 0, count: 6 }])
    && JSON.stringify(m.mtllibs) === JSON.stringify(["quad.mtl"]), m);
});
tryCase("obj: corner forms, negative indices and material groups", () => {
  const m = O.parseObj(["v 0 0 0", "v 1 0 0", "v 0 1 0", "vn 0 0 1", "f 1 2 3", "usemtl red", "f -3//1 -2//1 -1//1",
    "usemtl red", "usemtl blue", "f 1/ 2 3", "g ignored", "s off", "o name", "f 1 2 9"].join("\r\n"));
  check("obj: corner forms, negative indices and material groups",
    m.positions.length === 27 && m.normals === null && m.uvs === null
    && JSON.stringify(m.groups) === JSON.stringify([{ material: null, start: 0, count: 3 }, { material: "red", start: 3, count: 3 },
                                                      { material: "blue", start: 6, count: 3 }])
    && JSON.stringify(arr(m.positions.slice(9, 12))) === JSON.stringify([0, 0, 0])
    && JSON.stringify(arr(m.positions.slice(12, 15))) === JSON.stringify([1, 0, 0]), m);
});
tryCase("obj: an empty or broken file gives no triangles", () => {
  const a = O.parseObj(""), b = O.parseObj("f 1 2 3\nv 1 2"), c = O.parseObj(null);
  check("obj: an empty or broken file gives no triangles",
    a.positions.length === 0 && b.positions.length === 0 && c.groups.length === 0 && a.normals === null, { a, b });
});
tryCase("mtl: colour, opacity, shininess and the picture after its options", () => {
  const m = O.parseMtl(["# materials", "newmtl white", "Kd 1 0.5 2", "Ns 30", "map_Kd -s 1 1 1 -clamp on door 1.jpg",
    "newmtl glass", "Tr 0.75", "newmtl veil", "d 0.4", "map_Kd   wood.png  ", "Kd x y z"].join("\n"));
  check("mtl: colour, opacity, shininess and the picture after its options",
    JSON.stringify(m.white) === JSON.stringify({ color: [1, 0.5, 1], opacity: 1, shininess: 30, map: "door 1.jpg" })
    && Math.abs(m.glass.opacity - 0.25) < 1e-9 && m.glass.map === null && m.veil.opacity === 0.4
    && m.veil.map === "wood.png" && JSON.stringify(m.veil.color) === JSON.stringify([0, 0, 0]), m);
});
tryCase("paths: a reference resolves in its folder and stays inside the library", () => {
  const got = {
    folder: O.folderOf("Lib/fridge/fridge.obj"), top: O.folderOf("a.obj"),
    same: O.resolveIn("Lib/fridge/", "fridge.mtl", "Lib"), sub: O.resolveIn("Lib/fridge/", "tex/door.jpg", "Lib"),
    up: O.resolveIn("Lib/fridge/", "../shared/wood.png", "Lib"), out: O.resolveIn("Lib/fridge/", "../../other/x.png", "Lib"),
    abs: O.resolveIn("Lib/fridge/", "/etc/x.png", "Lib"), scheme: O.resolveIn("Lib/fridge/", "http://e.x/a.png", "Lib"),
    back: O.resolveIn("Lib/fridge/", "a\\b.png", "Lib"),
  };
  check("paths: a reference resolves in its folder and stays inside the library",
    got.folder === "Lib/fridge/" && got.top === "" && got.same === "Lib/fridge/fridge.mtl" && got.sub === "Lib/fridge/tex/door.jpg"
    && got.up === "Lib/shared/wood.png" && got.out === null && got.abs === null && got.scheme === null && got.back === null, got);
});

process.stdout.write(JSON.stringify({ cases, failures }) + "\n", () => process.exit(failures.length ? 1 : 0));
