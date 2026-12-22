// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The geometry of the walking calibration's page (views/ar_walk_geometry.js, T0389 A307): the two-pin alignment on the
// vectors that the server's walk_track.py also reads (tests/data/walk_vectors.json), its inverse, and the walls of the house.
//
// usage: ar_walk_geometry.mjs <www/padspan-ha dir> <tests/data dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [WWW, DATA] = process.argv.slice(2);
const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const G = await import(pathToFileURL(join(WWW, "views", "ar_walk_geometry.js")).href);
const near = (a, b, eps = 1e-9) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);

const vectors = JSON.parse(readFileSync(join(DATA, "walk_vectors.json"), "utf-8"));
for (const c of vectors.alignments) {
  const al = G.alignFromPins(c.p1, c.q1, c.p2, c.q2, c.z_base, c.floor_y);
  for (const pt of c.points) {
    const got = G.toHouse(al, ...pt.ar);
    check(`${c.name}: ${JSON.stringify(pt.ar)} is ${JSON.stringify(pt.house)}`, near(got, pt.house), got);
    const back = G.houseToAr(al, ...pt.house);
    check(`${c.name}: the inverse of ${JSON.stringify(pt.house)}`, near(back, pt.ar), back);
  }
}

const refuse = (fn) => { try { fn(); return null; } catch (e) { return e.code || String(e); } };
check("pins under 1m apart are refused", refuse(() => G.alignFromPins([0, 0], [0, 0], [0.4, 0], [0.4, 0])) === "pins_too_close");
check("pins whose spans disagree are refused", refuse(() => G.alignFromPins([0, 0], [0, 0], [3, 0], [5, 0])) === "pins_disagree");

const rooms = {
  Hall: { floor_id: "down", type: "poly", points_m: [[0, 0], [4, 0], [4, 3], [0, 3]] },
  Loft: { floor_id: "up", type: "poly", points_m: [[0, 0], [2, 0], [2, 2]] },
  Dot: { floor_id: "down", type: "poly", points_m: [[0, 0], [1, 1]] },
  Ring: { floor_id: "down", type: "circle", cx_m: 1, cy_m: 1, r_m: 1 },
  Lost: { floor_id: "cellar", type: "poly", points_m: [[0, 0], [1, 0], [1, 1]] },
};
const quads = G.wallQuads(rooms, { down: 0, up: 2.6 }, 2.4);
check("a four sided room gives four walls and a triangle three", quads.filter((q) => q.room === "Hall").length === 4 && quads.filter((q) => q.room === "Loft").length === 3, quads.length);
check("a wall runs from the floor's base to its height", quads.filter((q) => q.room === "Loft").every((q) => q.z0 === 2.6 && Math.abs(q.z1 - 5.0) < 1e-9), quads.filter((q) => q.room === "Loft")[0]);
check("a two point shape, a circle and a floor with no base give no wall", !quads.some((q) => ["Dot", "Ring", "Lost"].includes(q.room)), quads.map((q) => q.room));
check("the last wall closes the outline", quads.filter((q) => q.room === "Hall")[3].b[0] === 0 && quads.filter((q) => q.room === "Hall")[3].b[1] === 0);
check("no geometry is no wall", G.wallQuads(null, {}).length === 0 && G.wallQuads({}, null).length === 0);

const al = G.alignFromPins([0, 0], [10, 10], [2, 0], [10, 12], 0, 0);
const ar = G.quadsInAr(al, G.wallQuads({ Hall: rooms.Hall }, { down: 0 }, 2.4));
check("the walls in the camera's frame have four corners each, and the first corner is the plan's first point", ar.length === 4 && ar.every((q) => q.corners.length === 4)
  && near(G.toHouse(al, ...ar[0].corners[0]), [0, 0, 0]), ar[0]);

console.log(JSON.stringify({ cases, failures }));
