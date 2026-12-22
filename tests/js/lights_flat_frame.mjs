// The Lights map's frame in 2D Map Mode: fabricFrame(..., flat = true).
// The frame projects top-down, stacks the floors one above another with no
// overlap, ignores a saved puzzle layout, and its inverse returns the same
// metres for a click or a drag on any floor.
//
// Run:  node tests/js/lights_flat_frame.mjs <www/padspan-ha dir>
// Prints one JSON line: { "cases": {name: bool}, "failures": [...] }.
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: lights_flat_frame.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const failures = [], cases = {};
const check = (name, ok, detail) => { cases[name] = cases[name] === false ? false : !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const ISO = await import(pathToFileURL(join(WWW, "views", "iso_lights.js")).href);

const rect = (floor_id, x0, y0, x1, y1) => ({ type: "poly", floor_id, points_m: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const FLOORS = [{ id: "main", name: "Main", level: 0 }, { id: "upper", name: "Upper", level: 1 }];
const MODEL = { floors: FLOORS, light_positions_m: {}, rf_barriers_m: [], room_geometry_m: {
  Kitchen: rect("main", 0, 0, 6, 5), Living: rect("main", 6.2, 0, 12, 8),
  Bed: rect("upper", 0, 0, 6, 5), Bath: rect("upper", 6.2, 0, 9, 4) } };
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol;

const flat = ISO.fabricFrame(MODEL, FLOORS, 150, 0, 0, null, true);
const iso = ISO.fabricFrame(MODEL, FLOORS, 150, 0, 0, null);
const levels = flat.levels;
check("flat: both floors are levels", levels.length === 2, levels);

const z0 = levels[0], z1 = levels[1];
const a = flat.iso(3, 2, z0), bx = flat.iso(4, 2, z0), by = flat.iso(3, 3, z0);
check("flat: one metre east moves only right, by the scale", near(bx[0] - a[0], flat.scale) && near(bx[1], a[1]), [a, bx, flat.scale]);
check("flat: one metre south moves only down, by the scale", near(by[1] - a[1], flat.scale) && near(by[0], a[0]), [a, by]);

const ia = iso.iso(3, 2, z0), ib = iso.iso(4, 2, z0);
check("iso: without the flag the frame stays isometric", !near(ib[1], ia[1]), [ia, ib]);

for (const z of levels) for (const [x, y] of [[0.5, 0.5], [3, 2], [11, 7.5], [8, 3.5]]) {
  const q = flat.iso(x, y, z), back = flat.isoInv(q[0], q[1], z);
  check(`flat: a click maps back to the same metres on level ${z}`, near(back[0], x, 1e-6) && near(back[1], y, 1e-6), { x, y, q, back });
}

const ys = (z) => Object.values(MODEL.room_geometry_m).filter(r => (r.floor_id === "main") === (z === z0))
  .flatMap(r => r.points_m.map(p => flat.iso(p[0], p[1], z)[1]));
check("flat: the upper floor sits wholly above the main floor", Math.max(...ys(z1)) < Math.min(...ys(z0)), [Math.max(...ys(z1)), Math.min(...ys(z0))]);

const placed = ISO.fabricFrame(MODEL, FLOORS, 150, 0, 0, { [z1]: [40, -30, 20, 1.3, 10] }, true);
const p1 = placed.iso(3, 2, z1), f1 = flat.iso(3, 2, z1);
check("flat: a saved puzzle layout does not move a floor", near(p1[0], f1[0]) && near(p1[1], f1[1]), [p1, f1]);

const turned = ISO.fabricFrame(MODEL, FLOORS, 150, 0, 30, null, true);
const qt = turned.iso(5, 4, z0), bt = turned.isoInv(qt[0], qt[1], z0);
check("flat: a turned house still maps a click back", near(bt[0], 5, 1e-6) && near(bt[1], 4, 1e-6), { qt, bt });

console.log(JSON.stringify({ cases, failures }));
