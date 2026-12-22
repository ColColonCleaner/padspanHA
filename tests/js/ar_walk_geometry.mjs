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

// ── the alignment as a matrix ──
{
  const al = G.alignFromPins([0, 0], [10, 10], [2, 0], [10, 12], 1.5, 0.2);
  const m = G.alignmentMatrix(al);
  const apply = (x, y, z) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]];
  const pts = [[0, 0, 0], [10, 10, 1.5], [12.3, 7.1, 2.0], [-4, 25, 5]];
  check("the matrix gives the same point as houseToAr", pts.every((p) => near(apply(...p), G.houseToAr(al, ...p), 1e-5)), pts.map((p) => [apply(...p), G.houseToAr(al, ...p)]));
  const turned = G.alignFromPins([0, 0], [0, 0], [0, 2], [2, 0], 0, 0);
  const mt = G.alignmentMatrix(turned);
  check("a quarter turn is in the matrix", Math.abs(mt[0]) < 1e-6 && Math.abs(Math.abs(mt[2]) - 1) < 1e-6 && Math.abs(mt[13]) < 1e-6);
  check("the matrix is 16 floats with 1 at the end", m.length === 16 && m[15] === 1 && m instanceof Float32Array);
}

// ── the alignment from one pose ──
{
  const al = G.alignFromPose([0, 0], [0, -1], [10, 10], 270, 2.6, 0.2);
  check("looking along -z where the plan's heading is up the page is no turn", near(G.toHouse(al, 0, 1.6, -3), [10, 7, 4.0]), G.toHouse(al, 0, 1.6, -3));
  const east = G.alignFromPose([1, 2], [0, -1], [5, 5], 0, 0, 0);
  check("the camera's place is the person's place, and the heading is the plan's", near(G.toHouse(east, 1, 0, 2), [5, 5, 0]) && near(G.toHouse(east, 1, 0, 1), [6, 5, 0], 1e-9), [G.toHouse(east, 1, 0, 2), G.toHouse(east, 1, 0, 1)]);
  const slanted = G.alignFromPose([0, 0], [3, -3], [0, 0], 315, 0, 0);          // looking up-right in the camera frame, at up-right on the plan
  check("any view direction, not only an axis, is turned to the heading", near(G.toHouse(slanted, 1, 0, -1), [1, -1, 0], 1e-9), G.toHouse(slanted, 1, 0, -1));
  check("a view that is nearly straight up or down gives no heading", refuse(() => G.alignFromPose([0, 0], [0.1, -0.1], [0, 0], 0)) === "tilted" && refuse(() => G.alignFromPose([0, 0], [0, 0], [0, 0], 0)) === "tilted");
  const nud = G.nudged(al, 1, -2, 90);
  check("a nudge shifts the plan place and turns about it", near(G.toHouse(nud, 0, 0, 0).slice(0, 2), [11, 8], 1e-9), G.toHouse(nud, 0, 0, 0));
}

console.log(JSON.stringify({ cases, failures }));
