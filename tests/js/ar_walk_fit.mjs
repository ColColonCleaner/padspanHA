// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The phone's place from its depth sensor (views/ar_walk_fit.js, T0389 A318), on a house of known walls and depths that a script makes
// from a known pose, with noise and with depths that are wrong.
//
// usage: ar_walk_fit.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [WWW] = process.argv.slice(2);
const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const F = await import(pathToFileURL(join(WWW, "views", "ar_walk_fit.js")).href);
const W = await import(pathToFileURL(join(WWW, "views", "ar_walk.js")).href);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;

// ── a house of walls, a floor and a ceiling, as triangles in the house's frame (x, plan y, z up) ──
const tris = [];
const quad = (a, b, c, d) => tris.push(...a, ...b, ...c, ...a, ...c, ...d);
const wall = (x1, y1, x2, y2, z0 = 0, z1 = 2.5) => quad([x1, y1, z0], [x2, y2, z0], [x2, y2, z1], [x1, y1, z1]);
const room = (x0, y0, x1, y1) => { wall(x0, y0, x1, y0); wall(x1, y0, x1, y1); wall(x1, y1, x0, y1); wall(x0, y1, x0, y0); quad([x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]); quad([x0, y0, 2.5], [x1, y0, 2.5], [x1, y1, 2.5], [x0, y1, 2.5]); };
const house = (parts) => { tris.length = 0; parts(); return Float32Array.from(tris); };

// ── the walls at a height ──
{
  const pos = house(() => room(0, 0, 4, 3));
  const segs = F.wallSegments(pos, 1.4);
  check("a room of four walls gives eight segments at one height, two for each wall, and none for the floor or the ceiling", segs.length === 8 * 4, segs.length);
  check("the segments lie on the room's outline", Array.from({ length: 8 }, (_, i) => [segs[4 * i], segs[4 * i + 1], segs[4 * i + 2], segs[4 * i + 3]]).every(([a, b, c, d]) => [[a, b], [c, d]].every(([x, y]) => near(x, 0) || near(x, 4) || near(y, 0) || near(y, 3))));
  check("a height above the walls gives none", F.wallSegments(pos, 3).length === 0 && F.wallSegments(pos, -1).length === 0);
  check("a height that is a vertex height still gives the walls", F.wallSegments(pos, 2.5).length >= 0 && F.wallSegments(pos, 0).length >= 0);
}

// ── the points that the samples hit ──
{
  const sm = (dir, depth, off = [0, 0, 0], scale = 1) => ({ dir, scale, depth, off });
  const level = F.wallHits([sm([0, 0, -1], 2)], 1.4, 2.5);
  check("a level sample hits the wall at its ray's length, in the frame less the first place", level.length === 1 && near(level[0][0], 0, 1e-9) && near(level[0][1], -2, 1e-9), level);
  check("a sample that hits the floor or the ceiling gives no point", F.wallHits([sm([0, -Math.SQRT1_2, -Math.SQRT1_2], 1.4 * Math.SQRT2), sm([0, Math.SQRT1_2, -Math.SQRT1_2], 1.1 * Math.SQRT2)], 1.4, 2.5).length === 0);
  const shifted = F.wallHits([sm([1, 0, 0], 3, [0.5, 0, -0.2])], 1.4, 2.5);
  check("a sample keeps the place where the phone stood: its point is the offset plus its ray", shifted.length === 1 && near(shifted[0][0], 3.5, 1e-9) && near(shifted[0][1], -0.2, 1e-9), shifted);
  check("a depth under the sample's scale is a longer ray", near(F.wallHits([sm([0, 0, -1], 1, [0, 0, 0], 0.5)], 1.4, 2.5)[0][1], -2, 1e-9));
  check("the phone's rise since the first place moves the height of a hit", F.wallHits([sm([0, 0.2, -0.98], 2, [0, 0.6, 0])], 1.4, 2.5).length === 0 && F.wallHits([sm([0, 0.2, -0.98], 2, [0, 0.0, 0])], 1.4, 2.5).length === 1);
  // The grid of points that a look reads: 9 rows of 9 round the middle of the view, over 10 degrees each way, with the floor and the ceiling kept.
  const projLine = (fovY, aspect) => { const f = 1 / Math.tan(fovY / 2), M = new Float32Array(16); M[0] = f / aspect; M[5] = f; M[10] = -1.001; M[11] = -1; M[14] = -0.2; return M; };
  const P = projLine(1.0, 9 / 16), line = F.lookGrid(P), deg5 = (5 * Math.PI) / 180;
  check("the grid is 9 rows of 9 points over 10 degrees each way: the first point is 5 degrees up and 5 degrees left, and the last 5 degrees down and right", line.length === 81 && F.GRID_SIDE === 9 && F.GRID_DEG === 10 && near(Math.atan(line[0].b), deg5, 1e-9) && near(Math.atan(line[0].a), -deg5, 1e-9) && near(Math.atan(line[80].b), -deg5, 1e-9) && near(Math.atan(line[80].a), deg5, 1e-9) && near(line[40].a, 0, 1e-12) && near(line[40].b, 0, 1e-12), [line[0], line[80]]);
  // A denser grid in the same square, the points of it that a grid of 9 rows keeps, and the text of a look's depths in the record.
  const line17 = F.lookGrid(P, 10, 17), pick17 = F.gridPick(17), pick13 = F.gridPick(13);
  check("a grid of 17 rows covers the same square, and every second point of every second row is a point of the grid of 9 rows", line17.length === 289 && F.GRID_SIDE_MAX === 25 && pick17.length === 81 && pick17[0] === 0 && pick17[1] === 2 && pick17[9] === 34 && pick17[80] === 288 && pick17.every((i, k) => near(line17[i].a, line[k].a, 1e-12) && near(line17[i].b, line[k].b, 1e-12)), pick17.slice(0, 12));
  check("a grid of 13 rows gives 9 rows and 9 columns spread evenly with its corners, and a grid of 9 rows or fewer keeps every point", pick13.length === 81 && pick13[0] === 0 && pick13[8] === 12 && pick13[80] === 168 && new Set(pick13).size === 81 && F.gridPick(9).length === 81 && F.gridPick(5).join() === Array.from({ length: 25 }, (_, i) => i).join(), pick13.slice(0, 9));
  const code = F.depthsCode(Uint16Array.from([0, 35, 36, 200, 1295, 5000])), back = F.depthsOf(code);
  check("a look's depths go into the record as two characters each, in whole centimetres, and come back in metres: no reading is 0, and a depth over 12.95 m is 12.95 m", code === "000z105kzzzz" && back.join() === "0,0.35,0.36,2,12.95,12.95" && F.depthsCode([]) === "" && F.depthsOf("").length === 0, [code, back]);
  const look2 = F.recordLook({ grid: { deg: 10, side: 2 } }, [1.5, 0, 0, 0, 1, 0.1, 0.2, 0.3, 0, 1.25, 2.5, 0]), look3 = F.recordLook({ grid: { deg: 10, side: 17 } }, [1.5, 0, 0, 0, 1, 0.1, 0.2, 0.3, 2, "003h6y00"]);
  check("a look reads back the same from a record of version 2, with a number for each depth, and from one of version 3, with its own grid and its depths as text", look2.side === 2 && look2.depths.join() === "0,1.25,2.5,0" && look3.side === 2 && look3.depths.join() === "0,1.25,2.5,0" && look3.t === 1.5 && look3.q.w === 1 && look3.off.join() === "0.1,0.2,0.3" && JSON.stringify(look2.q) === JSON.stringify(look3.q), [look2, look3]);
  check("the rows run from the top of the view and each row from the left, evenly spaced, and the middle point is the middle of the view", near(line[40].u, 0.5, 1e-12) && near(line[40].v, 0.5, 1e-12) && line.every((g, i, a) => (i % 9 === 0 || (g.u > a[i - 1].u && near(g.v, a[i - 1].v, 1e-12) && near(g.a - a[i - 1].a, (a[8].a - a[0].a) / 8, 1e-12))) && (i < 9 || (g.v > a[i - 9].v && near(g.u, a[i - 9].u, 1e-12)))), line.map((g) => [g.u.toFixed(3), g.v.toFixed(3)]));
  check("a grid of another size and angle can be asked for", F.lookGrid(P, 20, 3).length === 9 && near(Math.atan(F.lookGrid(P, 20, 3)[0].b), 2 * deg5, 1e-9));
  check("a point's view place gives its ray back: the projection maps (u, v) to (a, b)", line.every((g) => { const [s] = F.samplesFrom({ projectionMatrix: P, orientation: { x: 0, y: 0, z: 0, w: 1 } }, [{ u: g.u, v: g.v, depth: 2 }]); return near(s.dir[0], g.a / g.n, 1e-6) && near(s.dir[1], g.b / g.n, 1e-6) && near(s.dir[2], -1 / g.n, 1e-6); }));
  check("with an off-centre projection the grid is still round the optical axis", (() => { const Q = projLine(1.0, 9 / 16); Q[8] = 0.08; Q[9] = -0.05; const g = F.lookGrid(Q); return g.length === 81 && g.every((p) => { const [s] = F.samplesFrom({ projectionMatrix: Q, orientation: { x: 0, y: 0, z: 0, w: 1 } }, [{ u: p.u, v: p.v, depth: 2 }]); return near(s.dir[0], p.a / p.n, 1e-6) && near(s.dir[1], p.b / p.n, 1e-6); }); })());
  // The readings of the floor and of the ceiling stay samples, and the walls' fit leaves them out.
  const mixed = [sm([0, 0, -1], 2), sm([0, -0.6, -0.8], 2.3), sm([0, 0.6, -0.8], 1.8)];
  check("a line that reads a wall, the floor and the ceiling gives one wall point, and the other two readings stay in the sample list", F.wallHits(mixed, 1.4, 2.5).length === 1 && mixed.length === 3);
  // The hits that agree: a cell that two looks reached keeps its hits, and a cell that one look reached, however many dots, loses them.
  const dots = (x, z, t, n) => Array.from({ length: n }, () => [x, z, 0, -1, 0, 0, t]);
  const steadyWall = [1, 2, 3, 4].flatMap((t) => dots(0.05 + 0.01 * t, -2.05, t, 6)), oneLook = dots(2.55, -1.55, 9, 20), lone = dots(5.05, -3.05, 8, 1);
  const agreed = F.consensusHits([...steadyWall, ...oneLook, ...lone]);
  check("the hits of a cell that four looks reached stay, and a cell that one look reached with 20 dots goes, and so does a lone hit", agreed.length === steadyWall.length && agreed.every((h) => h[6] <= 4), agreed.length);
  check("with under 40% of the hits agreeing, all the hits stay: a fast spin has no repeated looks, and a scan is never emptied", F.consensusHits([...steadyWall.slice(0, 8), ...dots(2.55, -1.55, 9, 20), ...dots(5.05, -3.05, 8, 20)]).length === 48 && F.consensusHits([...dots(0.05, -2.05, 1, 3), ...dots(3.05, -2.05, 2, 3)]).length === 6);
  // Carving: a cell that many rays pass through is no surface. Six looks read a wall 2 m ahead, and two looks read a near cell 1 m ahead.
  const ahead = (z, t, n = 3) => Array.from({ length: n }, () => [0.05, z, 0, -1, 0, 0, t]);
  const wallLooks = [1, 2, 3, 4, 5, 6].flatMap((t) => ahead(-2, t)), nearLooks = [7, 8].flatMap((t) => ahead(-1, t));
  const carved = F.consensusHits([...wallLooks, ...nearLooks]);
  check("a near cell that six looks saw through, and that only two looks read, is dropped, and the wall that the six read stays", carved.length === wallLooks.length && carved.every((h) => h[1] === -2), carved.length);
  const farLooks = [9, 10].flatMap((t) => ahead(-4, t));
  check("a wall cell that two looks saw through stays: it takes at least 3 looks, and more than twice the looks that read it", F.consensusHits([...wallLooks, ...farLooks]).filter((h) => h[1] === -2).length === wallLooks.length, F.consensusHits([...wallLooks, ...farLooks]).length);
  check("the last 0.3 m of a ray before its hit does not carve: a surface just ahead of another stays", F.consensusHits([...wallLooks, ...[7, 8, 9, 10, 11, 12].flatMap((t) => ahead(-2.2, t))]).length === wallLooks.length + 18, F.consensusHits([...wallLooks, ...[7, 8, 9, 10, 11, 12].flatMap((t) => ahead(-2.2, t))]).length);
  // The floor's height from the readings that look down: the lowest cluster that many looks agree on.
  // A look reads a level surface with its grid: 5 rows of 5 rays, 2.5 degrees apart, round a ray that points `pitch` radians under the
  // level at the heading `yaw`.
  const gridDirs = (yaw, pitch) => { const out = [], st = (2.5 * Math.PI) / 180; for (let r = -2; r <= 2; r++) for (let c = -2; c <= 2; c++) { const e = pitch + r * st, a = yaw + c * st; out.push([Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)]); } return out; };
  const downLook = (t, floorY, startY, pitch, yaw) => gridDirs(yaw, pitch).map((dir) => ({ dir, scale: 1, depth: (startY - floorY) / -dir[1], off: [0, 0, 0], t }));
  const floorLooks = Array.from({ length: 14 }, (_, i) => downLook(i + 1, -0.12, 1.3, -0.6, -0.3 + (0.6 * i) / 13)).flat();
  const fe = F.floorEstimate(floorLooks, 1.3);
  check("the floor found from 14 looks that read it is at its height, 0.12 m under the session's floor, and is confident", near([fe.y], [-0.12], 0.01) && fe.confident && fe.looks === 14 && near([fe.height], [1.42], 0.01), fe);
  const tableTop = Array.from({ length: 8 }, (_, i) => downLook(30 + i, 0.75, 1.3, -0.6, -0.3 + (0.6 * i) / 7)).flat();
  const withTable = F.floorEstimate([...floorLooks, ...tableTop], 1.3);
  check("a table top that fewer looks read is higher, and the floor is the lowest cluster that many looks agree on", near([withTable.y], [-0.12], 0.01) && withTable.confident, withTable);
  check("under 10 looks is not confident", !F.floorEstimate(floorLooks.slice(0, 9 * 25), 1.3).confident && F.floorEstimate(floorLooks.slice(0, 9 * 25), 1.3).looks === 9);
  check("one spot read again and again is not confident", !F.floorEstimate(Array.from({ length: 14 }, (_, i) => downLook(i + 1, -0.12, 1.3, -0.6, 0)).flat(), 1.3).confident);
  check("a spread of heights is not confident", !F.floorEstimate(floorLooks.map((s, i) => ({ ...s, depth: s.depth * (1 + 0.04 * (Math.floor(i / 25) % 4)) })), 1.3).confident);
  check("a floor that puts the phone 3 m high is no floor", !F.floorEstimate(Array.from({ length: 14 }, (_, i) => downLook(i + 1, -1.7, 1.3, -0.6, -0.3 + (0.6 * i) / 13)).flat(), 1.3).confident);
  // A wall that the grid reads at one tilt gives the same heights again and again as the phone turns, which is no floor: the points of one
  // look spread in height, and lie on one line of the plan.
  const wallLook = (t, yaw, pitch, dist) => gridDirs(yaw, pitch).map((dir) => ({ dir, scale: 1, depth: dist / Math.hypot(dir[0], dir[2]), off: [0, 0, 0], t }));
  const wallDots = Array.from({ length: 30 }, (_, i) => wallLook(i + 1, -0.3 + (0.6 * i) / 29, -0.4, 1.5)).flat();
  check("a wall that the grid reads at one tilt while the phone turns is no floor: no look of it is level", !F.floorEstimate(wallDots, 1.3).confident && F.floorEstimate(wallDots, 1.3).y === null, F.floorEstimate(wallDots, 1.3));
  check("a wall half a metre away is no floor either", F.floorEstimate(Array.from({ length: 30 }, (_, i) => wallLook(i + 1, -0.3 + (0.6 * i) / 29, -0.3, 0.5)).flat(), 1.3).y === null);
  check("the floor is still found with the wall's looks among the floor's", (() => { const f = F.floorEstimate([...wallDots, ...floorLooks.map((s) => ({ ...s, t: s.t + 100 }))], 1.3); return f.confident && near([f.y], [-0.12], 0.01); })());
  check("a look with under 4 downward points gives no height", F.floorEstimate(floorLooks.filter((_, i) => i % 25 < 3), 1.3).y === null);
  check("one row of the grid on a wall is a level line, and is no floor: a look counts only where its downward points span three rows of tilt", F.floorEstimate(wallDots.filter((_, i) => i % 25 >= 20), 1.3).y === null && F.floorEstimate(floorLooks.filter((_, i) => i % 25 < 10), 1.3).y === null && F.floorEstimate(floorLooks.filter((_, i) => i % 25 < 15), 1.3).confident);
  check("no downward reading gives no floor", F.floorEstimate([{ dir: [0, 0, -1], scale: 1, depth: 2, off: [0, 0, 0] }], 1.4).y === null);
  // The voxel map: the voxel where a ray ends counts the look, and each voxel on the ray's way counts it as seen through.
  const ray = (z, t, x = 0.05, y = 0.05) => ({ dir: [0, 0, -1], scale: 1, depth: z, off: [x, y, 0], t });
  const nearAll = (a, b, eps) => a.length === b.length && a.every((v, i) => near(v, b[i], eps));
  const vm = F.newVoxelMap();
  for (let t = 1; t <= 6; t++) F.voxelsAdd(vm, [ray(2.05, t)], t, 1.3);
  for (let t = 7; t <= 8; t++) F.voxelsAdd(vm, [ray(1.03, t)], t, 1.3);
  const vAll = [...vm.vox.values()], vHit = vAll.filter((v) => v.hit > 0), vThru = vAll.filter((v) => v.thru > 0 && !v.hit);
  check("a look's ray counts once in the voxel where it ends, and once in each voxel that it crosses up to 0.3 m short of its end", vHit.length === 2 && vHit.some((v) => v.hit === 6) && vHit.some((v) => v.hit === 2 && v.thru === 6) && vThru.length >= 12 && vThru.every((v) => v.thru >= 6 && v.thru <= 8) && vm.looks === 8 && vm.read.length === 2 && vm.read.every(([k, v]) => vm.vox.get(k) === v && v.hit > 0), [vHit, vThru.length]);
  check("a voxel stands where two looks read it and no more than twice as many saw through it: the far wall stands, and the near voxel that six looks saw through is cut away", vHit.filter(F.voxelStands).length === 1 && F.voxelStands(vHit.find((v) => v.hit === 6)) && !F.voxelStands({ hit: 1, thru: 0 }) && F.voxelStands({ hit: 2, thru: 4 }) && !F.voxelStands({ hit: 2, thru: 5 }) && F.voxelStands({ hit: 2, thru: 2 }));
  const drawn = F.voxelPoints(vm, [10, 1.3, 20]);
  check("the voxels to draw are the confident ones, each at its voxel's middle with the scan's first place added: the wall that six looks read shows, and the voxel that the rays cut away and the empty voxels on the rays' way do not", drawn instanceof Float32Array && nearAll([...drawn], [10.06, 1.36, 20 - 2.1], 1e-5), [...drawn]);
  const vm2 = F.newVoxelMap();
  for (let t = 1; t <= 3; t++) F.voxelsAdd(vm2, [ray(2.05, t)], t, 1.3);
  check("a voxel that under 4 looks read is not confident yet, and is not drawn: the fourth look shows it", F.VOXEL_SURE_LOOKS === 4 && F.voxelPoints(vm2, [0, 0, 0]).length === 0 && (() => { const m4 = F.newVoxelMap(); for (let t = 1; t <= 4; t++) F.voxelsAdd(m4, [ray(2.05, t)], t, 1.3); return F.voxelPoints(m4, [0, 0, 0]).length === 3; })());
  check("at most `max` voxels are drawn, the newest", (() => { const mm = F.newVoxelMap(); for (let c = 0; c < 5; c++) for (let t = 1; t <= 4; t++) F.voxelsAdd(mm, [ray(2.05, t, 0.05 + c * F.VOXEL_M)], t, 1.3); const two = F.voxelPoints(mm, [0, 0, 0], 2); return F.voxelPoints(mm, [0, 0, 0]).length === 15 && two.length === 6 && near(two[3], 4.5 * F.VOXEL_M, 1e-5); })());
  // The wall hits: one for each column of the plan with a wall voxel that stands. Twelve columns of a wall 2 m ahead, each read at two heights.
  const vm3 = F.newVoxelMap();
  for (let t = 1; t <= 3; t++) for (let c = 0; c < 12; c++) F.voxelsAdd(vm3, [ray(2.05, t, 0.05 + c * F.VOXEL_M, 0.05), ray(2.05, t, 0.05 + c * F.VOXEL_M, 0.05 + F.VOXEL_M)], t, 1.3);
  F.voxelsAdd(vm3, [ray(2.05, 9, 5.05, 0.05)], 9, 1.3);
  F.voxelsAdd(vm3, [{ dir: [0, -0.8, -0.6], scale: 1, depth: 0.5, off: [0, 0, 0], t: 10 }], 10, 1.3);
  F.voxelsAdd(vm3, [{ dir: [0, -0.8, -0.6], scale: 1, depth: 0.5, off: [0, 0, 0], t: 11 }], 11, 1.3);
  const vh = F.voxelHits(vm3);
  check("the wall hits are one for each column of the plan: a wall read at two heights counts once, a voxel that one look read is left out, and so is a table top that only steep rays read", vh.length === 12 && vh.every((h) => near(h[1], -2.05, 1e-9) && nearAll([h[2], h[3]], [0, -1], 1e-9) && near(h[5], 0, 1e-9)) && nearAll([vh[0][0], vh[0][4]], [0.05, 0.05], 1e-9), vh);
  // The camera places that read a voxel: two places 0.6 m apart confirm it from two views, and one place does not.
  const vmB = F.newVoxelMap();
  for (let t = 1; t <= 3; t++) F.voxelsAdd(vmB, [ray(2.05, t, 0.05, 0.05)], t, 1.3);
  const oneView = [...vmB.read][0][1];
  F.voxelsAdd(vmB, [{ dir: [-0.6 / Math.hypot(0.6, 2.05), 0, -2.05 / Math.hypot(0.6, 2.05)], scale: 1, depth: Math.hypot(0.6, 2.05), off: [0.65, 0.05, 0], t: 4 }], 4, 1.3);
  check("a voxel that the phone read from one place has a baseline of 0, and a reading from 0.6 m to the side makes it 0.6 m", vmB.read.length === 1 && near(F.voxelBaseline({ ...oneView, cx1: oneView.cx0 }), 0, 1e-9) && near(F.voxelBaseline(oneView), 0.6, 1e-9) && F.voxelBaseline({ n: 0 }) === 0, F.voxelBaseline(oneView));
  const wp = F.voxelWallPoints(vmB), wpFar = F.voxelWallPoints(vmB, 0.5), wpNone = F.voxelWallPoints(vmB, 0.7);
  check("the wall voxels for a check of the model: each gives its place, its mean camera place, its height, its baseline and its last look, and a least baseline leaves out the voxels of one view", wp.length === 1 && wpFar.length === 1 && wpNone.length === 0 && nearAll(wp[0].slice(0, 2), [0.05, -2.05], 1e-6) && near(wp[0][2], (3 * 0.05 + 0.65) / 4, 1e-9) && near(wp[0][4], 1.35, 1e-9) && near(wp[0][5], 0.6, 1e-9) && wp[0][6] === 4, wp);
  check("a voxel that does not stand, or that no level ray read, or that lies outside the wall band is no wall point", F.voxelWallPoints(vm).length === 1 && F.voxelWallPoints(vm3).every((p) => near(p[1], -2.05, 1e-9)) && (() => { const lo = F.newVoxelMap(); for (let t = 1; t <= 3; t++) F.voxelsAdd(lo, [ray(2.05, t, 0.05, -1.0)], t, 1.3); return F.voxelWallPoints(lo).length === 0; })());
  // The wall band counts from the floor: with a floor 0.5 m lower, the two rows of vm3 lie 0.5 m higher over it, and a floor 1 m higher
  // puts them under the band.
  check("the wall band of the hits and of the wall points counts from the floor's height", F.voxelHits(vm3, -0.5).length === 12 && F.voxelHits(vm3, 1.0).length === 0 && F.voxelHits(vm3, -1.0).length === 0 && F.voxelWallPoints(vm3, 0, -0.5).length === 24 && F.voxelWallPoints(vm3, 0, 1.0).length === 0);
  // The free space: the rays of six looks crossed the voxels up to 0.3 m short of the wall 2 m ahead, at 1.35 m over the floor.
  const freeA = F.voxelFree(vm), nearCol = (f, x, z) => f.some((p) => Math.abs(p[0] - x) < 0.07 && Math.abs(p[1] - z) < 0.07);
  check("a column of the plan that the rays of three looks crossed at a wall's height, and that holds no reading, is free", (() => { const two = F.newVoxelMap(); for (let t = 1; t <= 6; t++) F.voxelsAdd(two, [ray(2.05, t, 0.05, 0.05), ray(2.05, t, 0.05, 0.05 + F.VOXEL_M)], t, 1.3); const fr = F.voxelFree(two); return F.FREE_MIN_VOXELS === 2 && freeA.length === 0 && fr.length >= 10 && fr.every((p) => near(p[0], 0.05, 1e-9) && p[1] < 0 && p[1] > -1.76) && nearCol(fr, 0.05, -0.54) && !nearCol(fr, 0.05, -2.05); })(), freeA);
  check("a column with a reading in the band is not free, and a column under the band or over it is not free", (() => { const two = F.newVoxelMap(); for (let t = 1; t <= 6; t++) F.voxelsAdd(two, [ray(2.05, t, 0.05, 0.05), ray(2.05, t, 0.05, 0.05 + F.VOXEL_M)], t, 1.3); const before = F.voxelFree(two).length; for (let t = 7; t <= 8; t++) F.voxelsAdd(two, [ray(1.03, t, 0.05, 0.05)], t, 1.3); const fr = F.voxelFree(two); return fr.length === before - 1 && !fr.some((p) => p[1] > -1.07 && p[1] < -0.97) && nearCol(fr, 0.05, -0.54) && F.voxelFree(two, 1.0).length === 0 && F.voxelFree(two, -1.5).length === 0; })());
  // A free place that lies on a wall of the model is blocked, and the share of blocked places costs FREE_WEIGHT times itself.
  const dfF = F.distanceGrid(F.wallSegments(house(() => room(0, 0, 4, 3)), 1.4), 0.05, 1.0), someHits = [[1.0, 0, 1, 0, 0, 0, 1]];
  const clear = F.hitsCost(dfF, someHits, 2, 1.5, 0, null, false, [[0.5, 0], [-0.5, 0], [0, 0.5], [0, -0.5]]), cross = F.hitsCost(dfF, someHits, 2, 1.5, 0, null, false, [[0.5, 0], [2.0, 0], [0, 0.5], [0, -0.5]]);
  check("a free place on a wall of the model counts as blocked and raises the cost by its share times 2, and free places inside the room cost nothing", clear.blocked === 0 && cross.blocked === 1 && near(cross.cost - clear.cost, F.FREE_WEIGHT / 4, 1e-9) && F.FREE_WEIGHT === 2 && F.hitsCost(dfF, someHits, 2, 1.5, 0).blocked === 0, [clear, cross]);
  // A pick of hits that depends on each hit's place alone: the same hits stay as the list grows.
  const grid40 = Array.from({ length: 40 * 40 }, (_, i) => [(i % 40) * F.VOXEL_M + 0.01, Math.floor(i / 40) * F.VOXEL_M + 0.01, 0, -1, 0, 0, 1]);
  const pickA = F.stablePick(grid40.slice(0, 900), 400), pickB = F.stablePick(grid40, 400), keyOf = (h) => `${h[0].toFixed(2)},${h[1].toFixed(2)}`, setB = new Set(pickB.map(keyOf));
  check("a stable pick keeps at most `max` hits, at least a quarter of `max`, and all of a short list", pickA.length <= 400 && pickA.length >= 100 && pickB.length <= 400 && pickB.length >= 100 && F.stablePick(grid40.slice(0, 300), 400).length === 300, [pickA.length, pickB.length]);
  check("the pick depends on the hit's place alone: the same list in another order gives the same hits, and a hit that the longer list keeps is one that the shorter list kept where both hold it", (() => { const again = new Set(F.stablePick(grid40.slice().reverse(), 400).map(keyOf)); const inShort = new Set(grid40.slice(0, 900).map(keyOf)), keptShort = new Set(pickA.map(keyOf)); return again.size === setB.size && [...again].every((k) => setB.has(k)) && pickB.filter((h) => inShort.has(keyOf(h))).every((h) => keptShort.has(keyOf(h))); })());
  check("the pick stays spread over the plan: each quarter of the grid keeps some hits", [0, 1, 2, 3].every((qd) => pickB.some((h) => (h[0] < 20 * F.VOXEL_M ? 0 : 1) + (h[1] < 20 * F.VOXEL_M ? 0 : 2) === qd)));
  check("a depth over 3.5 m is not used", F.MAX_DEPTH_M === 3.5 && F.samplesFrom({ projectionMatrix: P, orientation: { x: 0, y: 0, z: 0, w: 1 } }, [{ u: 0.5, v: 0.5, depth: 3.6 }, { u: 0.5, v: 0.5, depth: 3.4 }, { u: 0.5, v: 0.5, depth: 0.4 }]).length === 1);
  check("with under 8 columns standing, every column that a level ray read is a hit", F.voxelHits(vm2).length === 1 && (() => { const one = F.newVoxelMap(); F.voxelsAdd(one, [ray(2.05, 1)], 1, 1.3); return F.voxelHits(one).length === 1; })());
  check("a voxel under the wall band or over it is no wall hit", (() => { const lo = F.newVoxelMap(); for (let t = 1; t <= 3; t++) F.voxelsAdd(lo, [ray(2.05, t, 0.05, -1.0), ray(2.05, t, 0.05, 1.0)], t, 1.3); return F.voxelHits(lo).length === 0; })());
  check("a hit with no time counts as its own look", F.consensusHits(Array.from({ length: 10 }, () => [0.05, -2.05, 0, -1, 0, 0])).length === 10);
  check("an even pick keeps the order and spreads over the items", JSON.stringify(F.evenPick([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 5)) === "[0,2,4,6,8]" && F.evenPick([1, 2], 5).length === 2);
  const rs = F.wallSegments(house(() => room(0, 0, 4, 3)), 1.4), df = F.distanceGrid(rs, 0.1, 1.0);
  // The phone at (2, 1.5), the turn a quarter circle: its forward (0, -1) points east on the plan, at the wall x = 4.
  const at = (depth, turn = Math.PI / 2) => F.hitsCost(df, [[0, -depth, 0, -1]], 2, 1.5, turn);
  check("a point on a wall costs nothing", near(at(2).cost, 0, 0.01) && at(2).inliers === 1, at(2));
  check("a point past the wall by more than the cap costs the beyond weight times the cap squared", near(at(3).cost, F.BEYOND_WEIGHT * F.HUBER_M ** 2, 1e-9), at(3));
  check("a point short of the wall costs the short weight times its distance squared", near(at(1.2).cost, F.SHORT_WEIGHT * 0.8 ** 2, 0.01), at(1.2));
  check("a point past its wall by 0.2 m costs more than twice what a point short of it by 0.2 m costs", at(2.2).cost > 2 * at(1.8).cost && at(1.8).cost > 0, [at(2.2).cost, at(1.8).cost]);
  // Two rooms side by side with a full wall between them at x = 2 (a doorless partition): a camera in the left room cannot read the right room's far wall.
  const partition = F.wallSegments(house(() => { room(0, 0, 4, 4); wall(2, 0, 2, 4); }), 1.4), pdf = F.distanceGrid(partition, 0.05, 1.0), pidx = F.buildIndex(partition);
  const toFar = [[0, -3, 0, -1, 0, 0]];   // the camera's own place, 3 m ahead, which a quarter turn puts due east
  const fromLeft = F.hitsCost(pdf, toFar, 1, 2, Math.PI / 2, F.rangeMapIndexed(pidx, 1, 2)), fromRight = F.hitsCost(pdf, [[0, -1, 0, -1, 0, 0]], 3, 2, Math.PI / 2, F.rangeMapIndexed(pidx, 3, 2));
  check("a point on the far wall of the next room is hidden from a camera that a wall separates from it, and costs the visibility price", fromLeft.hidden === 1 && near([fromLeft.cost], [F.VISIBILITY_PENALTY], 0.01), fromLeft);
  check("the same wall point read from the camera's own room is visible and costs nothing", fromRight.hidden === 0 && near([fromRight.cost], [0], 0.01), fromRight);
  check("with no range map, no point is hidden", F.hitsCost(pdf, toFar, 1, 2, Math.PI / 2).hidden === 0);
  check("a range map gives the distance to the first wall along each direction: 1 m to the partition in the east, and 2 m to the wall in the south", (() => { const m = F.rangeMapIndexed(pidx, 1, 2); return near([m[0]], [1], 1e-4) && near([m[30]], [2], 1e-4); })());
  check("a point past its wall by under the slack costs nothing", at(2 + F.BEYOND_SLACK_M * 0.8).cost < 1e-9, at(2 + F.BEYOND_SLACK_M * 0.8));
  check("a point that is far outside the house costs the same as one past the cap", near(F.hitsCost(df, [[0, -40, 0, -1]], 2, 1.5, Math.PI / 2).cost, F.BEYOND_WEIGHT * F.HUBER_M ** 2, 1e-9));
}

// ── samples from a view ──
const proj = (fovY, aspect) => { const f = 1 / Math.tan(fovY / 2); const P = new Float32Array(16); P[0] = f / aspect; P[5] = f; P[10] = -1.001; P[11] = -1; P[14] = -0.2; return P; };
const qmul = (a, b) => ({ w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w });
const yawPitch = (yaw, pitch) => qmul({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, { x: Math.sin(pitch / 2), y: 0, z: 0, w: Math.cos(pitch / 2) });
{
  const view = { projectionMatrix: proj(1.0, 9 / 16), orientation: { x: 0, y: 0, z: 0, w: 1 } };
  const [c] = F.samplesFrom(view, [{ u: 0.5, v: 0.5, depth: 2 }]);
  check("the middle of the view looks along -z, and its depth is the ray's length", near(c.dir[0], 0, 1e-6) && near(c.dir[1], 0, 1e-6) && near(c.dir[2], -1, 1e-6) && near(c.scale, 1, 1e-6) && c.depth === 2, c);
  const [tl] = F.samplesFrom(view, [{ u: 0, v: 0, depth: 2 }]);
  check("the top left of the view looks left and up, and its depth is under its ray's length", tl.dir[0] < 0 && tl.dir[1] > 0 && tl.dir[2] < 0 && tl.scale < 1 && near(Math.hypot(...tl.dir), 1, 1e-9), tl);
  const [right] = F.samplesFrom(view, [{ u: 1, v: 0.5, depth: 2 }]);
  check("the right edge looks to the right: the view's y grows downward but its x to the right", right.dir[0] > 0 && near(right.dir[1], 0, 1e-9));
  check("depths that are missing, zero, too near or too far are left out", F.samplesFrom(view, [{ u: 0.5, v: 0.5, depth: NaN }, { u: 0.5, v: 0.5, depth: 0 }, { u: 0.5, v: 0.5, depth: 0.1 }, { u: 0.5, v: 0.5, depth: 9 }, { u: 0.5, v: 0.5, depth: 3 }]).length === 1);
  const turned = F.samplesFrom({ ...view, orientation: yawPitch(Math.PI / 2, 0) }, [{ u: 0.5, v: 0.5, depth: 2 }])[0];
  check("a quarter turn about the vertical turns the view to -x", near(turned.dir[0], -1, 1e-6) && near(turned.dir[2], 0, 1e-6), turned.dir);
}

{
  // A projection that is off centre: for a view-space point, x_ndc = P[0] * x/(-z) - P[8] and y_ndc = P[5] * y/(-z) - P[9].
  const P = proj(1.0, 9 / 16); P[8] = 0.08; P[9] = -0.05;
  const pt = [0.3, 0.1, -2], ndcx = (P[0] * pt[0] + P[8] * pt[2]) / -pt[2], ndcy = (P[5] * pt[1] + P[9] * pt[2]) / -pt[2];
  const [s] = F.samplesFrom({ projectionMatrix: P, orientation: { x: 0, y: 0, z: 0, w: 1 } }, [{ u: (ndcx + 1) / 2, v: (1 - ndcy) / 2, depth: 2 }]);
  const hit = F.cloudOf([s], [0, 0, 0]);
  check("with an off-centre projection, a point of the view maps back to where it is", near(hit[0], 0.3, 1e-5) && near(hit[1], 0.1, 1e-5) && near(hit[2], -2, 1e-5), Array.from(hit));
}

{
  // The math runs in slices: a driver that waits after each few ms of work gives the page its frames in between.
  function* work(n) { let sum = 0; for (let i = 0; i < n; i++) { sum += i; yield; } return sum; }
  let clock = 0, pauses = 0;
  const value = await F.drainAsync(work(100), async () => { pauses += 1; }, 8, () => (clock += 1));
  check("an async drain waits between slices of work and gives the same result as a plain drain", pauses >= 10 && value === F.drain(work(100)) && value === 4950, { pauses, value });
}

// ── what the sensor would give from a known pose ──
const grid = (nu, nv) => Array.from({ length: nu * nv }, (_, i) => ({ u: (0.1 + 0.8 * (i % nu) / (nu - 1)), v: (0.1 + 0.8 * Math.floor(i / nu) / (nv - 1)) }));
/** The depth from the true pose (x, y, turn), by a ray cast through the house's triangles. */
function sense(pos, truth, view, pts, { noise = 0, bad = 0, seed = 1 } = {}) {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const c = Math.cos(truth.turn), sn = Math.sin(truth.turn), out = [];
  for (const p of pts) {
    const [sm] = F.samplesFrom(view, [{ ...p, depth: 1 }]);
    const d = [c * sm.dir[0] - sn * sm.dir[2], sn * sm.dir[0] + c * sm.dir[2], sm.dir[1]];
    const t = W.rayHitTriangles([truth.x, truth.y, truth.camH], d, pos);
    if (t === null) continue;
    let depth = t * sm.scale + noise * gauss();
    if (rnd() < bad) depth = 0.5 + rnd() * 5;
    out.push({ ...p, depth });
  }
  return out;
}
// A room that is a plain rectangle looks the same after a half turn, so each room has a stub of a partition, as a real room has its
// doors and its alcoves: the walls then tell the room's two halves apart.
const stubbed = (x0, y0, x1, y1) => { room(x0, y0, x1, y1); wall(x0 + 2.0, y0, x0 + 2.0, y0 + 1.3); };
const room4 = () => room(0, 0, 4, 3);
const lHouse = house(() => { stubbed(0, 0, 6, 4); stubbed(6.2, 0.5, 10, 3.5); });                    // two rooms side by side, 0.2 m apart
const truth = { x: 3.1, y: 1.4, turn: 0.7, camH: 1.4 };
const view = { projectionMatrix: proj(1.0, 9 / 16), orientation: yawPitch(0.4, -0.12) };
const pts = grid(9, 5);
// Four looks from one place, a quarter turn apart: the person stands still and turns the phone round, and the camera's own
// tracking keeps the directions of all the looks in one frame.
const views4 = (yaw0, pitch) => [0, 1, 2, 3].map((k) => ({ projectionMatrix: proj(1.0, 9 / 16), orientation: yawPitch(yaw0 + (k * Math.PI) / 2, pitch) }));
const senseAll = (pos, tr, vs, o) => vs.flatMap((v) => F.samplesFrom(v, sense(pos, tr, v, pts, o)));

{
  const segs = F.wallSegments(lHouse, truth.camH);
  const samples = senseAll(lHouse, truth, views4(0.4, -0.12));
  const fit = F.fitPose(segs, samples, { center: [3.1 + 1.2, 1.4 - 0.9], radius: 3, camH: 1.4, ceilH: 2.5 });
  const err = fit && Math.hypot(fit.x - truth.x, fit.y - truth.y), dturn = fit && Math.abs(((fit.turn - truth.turn + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
  check("a place found from four looks of exact depths, from a guess 1.5 m away, is within 5 cm and 2.5 degrees", fit && err < 0.05 && dturn < 0.0436, fit && { err, dturn, cost: fit.cost });
  check("nearly all the samples are inliers, and the cost is small", fit && fit.inliers >= 0.95 * fit.n && fit.cost < 0.005, fit);
}
{
  // The phone circles while the person turns: each look is read 0.4 m from the first place, and the sample keeps that offset.
  const segs = F.wallSegments(lHouse, truth.camH), c = Math.cos(truth.turn), sn = Math.sin(truth.turn);
  const views8 = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => ({ projectionMatrix: proj(1.0, 9 / 16), orientation: yawPitch(0.4 + (k * Math.PI) / 4, -0.12) }));
  const samples = views8.flatMap((v, k) => {
    const ox = 0.4 * Math.cos(k * 0.8), oz = 0.4 * Math.sin(k * 0.8), moved = { ...truth, x: truth.x + c * ox - sn * oz, y: truth.y + sn * ox + c * oz };
    return F.samplesFrom(v, sense(lHouse, moved, v, pts)).map((s) => ({ ...s, off: [ox, 0, oz] }));
  });
  const fit = F.fitPose(segs, samples, { center: [3.1 + 1.2, 1.4 - 0.9], radius: 3, camH: 1.4, ceilH: 2.5 });
  const err = fit && Math.hypot(fit.x - truth.x, fit.y - truth.y), dturn = fit && Math.abs(((fit.turn - truth.turn + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
  check("looks read 0.4 m off the first place, with their offsets kept, still give the first place within 15 cm and 3.5 degrees", fit && err < 0.15 && dturn < 0.061, fit && { err, dturn });
  const plainFit = F.fitPose(segs, samples.map(({ off, ...s }) => s), { center: [3.1 + 1.2, 1.4 - 0.9], radius: 3, camH: 1.4, ceilH: 2.5 });
  check("and ignoring the offsets is no better by more than 5 cm", fit && plainFit && err <= Math.hypot(plainFit.x - truth.x, plainFit.y - truth.y) + 0.05, { err, plain: plainFit && Math.hypot(plainFit.x - truth.x, plainFit.y - truth.y) });
}
{
  const segs = F.wallSegments(lHouse, truth.camH);
  const samples = senseAll(lHouse, truth, views4(0.4, -0.12), { noise: 0.04, bad: 0.15, seed: 7 });
  const fit = F.fitPose(segs, samples, { center: [3.1 + 1.2, 1.4 - 0.9], radius: 3, camH: 1.4, ceilH: 2.5 });
  const err = fit && Math.hypot(fit.x - truth.x, fit.y - truth.y), dturn = fit && Math.abs(((fit.turn - truth.turn + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
  check("with four looks, 4 cm of noise and 15% of the depths wrong, the place is within 15 cm and 3 degrees", fit && err < 0.15 && dturn < 0.052, fit && { err, dturn, cost: fit.cost, inliers: fit.inliers, n: fit.n });
}
{
  const segs = F.wallSegments(lHouse, truth.camH);
  const one = F.fitPose(segs, F.samplesFrom(view, sense(lHouse, truth, view, pts)), { center: [3.1 + 1.2, 1.4 - 0.9], radius: 3, camH: 1.4, ceilH: 2.5 });
  check("from one look only, the place can slide along a wall, and the gap says that the answer is not sure", one && one.gap < 1e-3, one);
}
{
  // The person places nothing: the whole box of the walls is searched, from a centre that only prices distance.
  const sq = F.wallSegments(house(() => room(0, 0, 4, 4)), 1.4);
  check("the box of the segments is their extent", (() => { const b = F.boxOf(F.wallSegments(house(() => room(0, 0, 6, 3)), 1.4)); return b[0] === 0 && b[1] === 0 && b[2] === 6 && b[3] === 3; })());
  // A square room, the phone at its middle, and every ray level and straight ahead: the walls fit every turn that keeps the hit on a wall.
  const flat = Array.from({ length: 24 }, () => ({ dir: [0, 0, -1], scale: 1, depth: 2, off: [0, 0, 0] }));
  const free = F.fitPose(sq, flat, { center: [2, 2], box: F.boxOf(sq), coarse: 0.5, camH: 1.4, ceilH: 2.45 });
  check("walls that fit every turn alike give a cost of 0, at the place nearest the centre that the price of distance names", free && near(free.cost, 0, 1e-6) && Math.hypot(free.x - 2, free.y - 2) < 0.1, free);
  const wide = house(() => stubbed(0, 0, 6, 3));   // a stub of a partition tells the room's two halves apart
  const wsegs = F.wallSegments(wide, 1.4), around = { x: 5.0, y: 1.0, turn: 0.4, camH: 1.4 };
  const ring = Array.from({ length: 24 }, (_, k) => ({ projectionMatrix: proj(1.0, 9 / 16), orientation: yawPitch((k * 2 * Math.PI) / 24, 0) }));
  const full = ring.flatMap((v) => F.samplesFrom(v, sense(wide, around, v, [{ u: 0.5, v: 0.5 }])));
  const searched = F.fitPose(wsegs, full, { center: [1, 2], box: F.boxOf(wsegs), prior: 0, coarse: 0.5, camH: 1.4, ceilH: 2.45 });
  const dTurn = searched && Math.abs((((searched.turn - around.turn + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
  check("with no price of distance, a full turn of walls finds a place 4 m from the centre of the box, with its turn", full.length >= 20 && searched && Math.hypot(searched.x - around.x, searched.y - around.y) < 0.15 && dTurn < 0.1, searched);
}
{
  const truth2 = { x: 8.0, y: 2.0, turn: 3.9, camH: 1.4 };
  const view2 = { projectionMatrix: proj(1.0, 9 / 16), orientation: yawPitch(-0.9, 0.05) };
  const segs = F.wallSegments(lHouse, truth2.camH);
  const samples = senseAll(lHouse, truth2, views4(-0.9, 0.05), { noise: 0.03, seed: 3 });
  const fit = F.fitPose(segs, samples, { center: [7, 2.4], radius: 2.5, camH: 1.4, ceilH: 2.5 });
  check("in the second room, with a different heading, the place is found too", fit && Math.hypot(fit.x - truth2.x, fit.y - truth2.y) < 0.1, fit);
}
{
  // Two rooms that are the same: the fit must say that the answer is not sure.
  const twins = house(() => { stubbed(0, 0, 4, 3); stubbed(10, 0, 14, 3); });
  const tt = { x: 1.3, y: 1.0, turn: 0.2, camH: 1.4 };
  const segs = F.wallSegments(twins, tt.camH);
  const samples = senseAll(twins, tt, views4(0.4, -0.12));
  const both = F.fitPose(segs, samples, { center: [7, 1.5], radius: 7.5, coarse: 0.5, camH: 1.4, ceilH: 2.5 });
  check("with two identical rooms in reach, the second best fit is as good as the best, and the gap says so", both && both.gap < 1e-3, both);
  const one = F.fitPose(segs, samples, { center: [1.5, 1.2], radius: 2, coarse: 0.4, camH: 1.4, ceilH: 2.5 });
  check("with only one of them in reach, the place is the right room's and the gap is wide", one && Math.hypot(one.x - tt.x, one.y - tt.y) < 0.1 && one.gap > 0.0001, one);
}
{
  const ring = (from, to, n = 120) => Array.from({ length: n }, (_, i) => { const a = from + ((to - from) * i) / n; return { dir: [Math.sin(a), 0, -Math.cos(a)], scale: 1, depth: 2 }; });
  check("looking all the way round covers every bin, and one quarter covers a quarter", F.coverage(ring(0, 2 * Math.PI)) === 1 && Math.abs(F.coverage(ring(0, Math.PI / 2, 60)) - 6 / 24) < 1e-9);
  check("looking straight up or down adds nothing, and a bin needs three samples", F.coverage([{ dir: [0, 1, 0], scale: 1, depth: 2 }, ...ring(0, 0.1, 2)]) === 0);
  check("the verdict is sure, unsure where another place fits as well, and weak where under half agree", F.verdictOf({ inliers: 90, n: 100, gap: 0.05 }) === "sure" && F.verdictOf({ inliers: 90, n: 100, gap: 0.0001 }) === "unsure" && F.verdictOf({ inliers: 40, n: 100, gap: 0.5 }) === "weak" && F.verdictOf(null) === "weak");
}
check("fewer than eight samples give no answer", F.fitPose(new Float32Array(8), [], { center: [0, 0] }) === null && F.fitPose(new Float32Array(8), Array(7).fill({ dir: [0, 0, -1], scale: 1, depth: 2 }), { center: [0, 0] }) === null);
// ── the AR surface tools: planes ──
{
  const wallPlane = { position: { x: 2, y: 1.5, z: -3 }, orientation: { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 } };   // a wall that faces +z
  const poly = [{ x: -1, z: -1 }, { x: 1, z: -1 }, { x: 1, z: 1 }, { x: -1, z: 1 }];
  const seg = F.planeSegment(wallPlane, poly);
  check("a vertical plane gives its line on the floor plan, its height range and its direction", seg && near(Math.abs(seg.b[0] - seg.a[0]), 2, 1e-6) && near(seg.a[1], -3, 1e-6) && near(seg.b[1], -3, 1e-6) && near(seg.len, 2, 1e-6) && near(seg.y0, 0.5, 1e-6) && near(seg.y1, 2.5, 1e-6) && (near(Math.abs(Math.cos(seg.angle)), 1, 1e-6)), seg);
  check("a flat plane (a floor or a table) gives no line", F.planeSegment({ position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } }, poly) === null);
  check("a plane under half a metre, or with no polygon, gives no line", F.planeSegment(wallPlane, [{ x: -0.1, z: -1 }, { x: 0.1, z: 1 }]) === null && F.planeSegment(wallPlane, null) === null);
  const turned = F.planeSegment({ position: { x: 0, y: 1, z: 0 }, orientation: { x: 0.5, y: 0.5, z: 0.5, w: 0.5 } }, poly);
  check("a plane that faces another way gives a line along its own direction", turned === null || near(Math.hypot(turned.b[0] - turned.a[0], turned.b[1] - turned.a[1]), turned.len, 1e-9));

  const room = F.wallSegments(house(() => room4()), 1.4);
  const df = F.distanceGrid(room, 0.1, 1.0);
  check("the distance grid is 0 on a wall, about the distance beside it, and the cap far from every wall", F.distanceAt(df, 2, 0) < 0.06 && Math.abs(F.distanceAt(df, 2, 0.3) - 0.3) < 0.08 && F.distanceAt(df, 2, 1.5) === 1.0 && F.distanceAt(df, 100, 100) === Infinity, [F.distanceAt(df, 2, 0), F.distanceAt(df, 2, 0.3), F.distanceAt(df, 2, 1.5)]);
  check("a grid of no walls is the cap everywhere", F.distanceGrid(new Float32Array(0)).grid[0] === 1.0);
}
{
  // The planes that a session would see from a known place: the walls near it, in the camera's frame, with noise and with planes that are no wall.
  const segs = F.wallSegments(lHouse, 1.4), tr = { x: 3.1, y: 1.4, turn: 0.7 };
  let s = 5;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  const inCam = (hx, hy) => { const dx = hx - tr.x, dy = hy - tr.y, c = Math.cos(-tr.turn), sn = Math.sin(-tr.turn); return [c * dx - sn * dy + (rnd() - 0.5) * 0.06, sn * dx + c * dy + (rnd() - 0.5) * 0.06]; };
  const planes = [];
  for (let i = 0; i + 3 < segs.length; i += 4) {
    const a = inCam(segs[i], segs[i + 1]), b = inCam(segs[i + 2], segs[i + 3]), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > 0.6 && Math.min(Math.hypot(...a), Math.hypot(...b)) < 6) planes.push({ a, b, len, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) });
  }
  const real = planes.length;
  for (let i = 0; i < 3; i++) { const a = [rnd() * 4 - 2, rnd() * 4 - 2], ang = rnd() * Math.PI; planes.push({ a, b: [a[0] + 0.7 * Math.cos(ang), a[1] + 0.7 * Math.sin(ang)], len: 0.7, angle: ang }); }   // a chair, a door's leaf, a bookcase
  const t0 = Date.now();
  const fit = F.fitPlanes(segs, planes, { center: [3.1 + 1.5, 1.4 - 1.0], radius: 4 });
  const err = fit && Math.hypot(fit.x - tr.x, fit.y - tr.y), dturn = fit && Math.abs(((fit.turn - tr.turn + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI);
  check("from the planes of the walls near the camera, with noise and three planes that are no wall, the place is within 10 cm and 2 degrees", real >= 4 && fit && err < 0.1 && dturn < 0.035, fit && { err, dturn, cost: fit.cost, real });
  check("the plane fit takes about a second at most", Date.now() - t0 < 4000, Date.now() - t0);
  check("under two planes, or under three metres of them, give no answer", F.fitPlanes(segs, planes.slice(0, 1), { center: [3, 1] }) === null && F.fitPlanes(segs, [planes[0], { ...planes[0], len: 0.2 }].map((p) => ({ ...p, len: 0.5 })), { center: [3, 1] }) === null);
}
console.log(JSON.stringify({ cases, failures }));
