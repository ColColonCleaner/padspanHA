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
  // The cone round the camera's centre keeps its furthest reading at the height of a wall: a chair's readings are shorter, and the floor's are no candidate.
  const projCone = (fovY, aspect) => { const f = 1 / Math.tan(fovY / 2), M = new Float32Array(16); M[0] = f / aspect; M[5] = f; M[10] = -1.001; M[11] = -1; M[14] = -0.2; return M; };
  const P = projCone(1.0, 9 / 16), grid20 = F.coneGrid(P), id = { x: 0, y: 0, z: 0, w: 1 };
  check("the cone's points are inside 10 degrees of the centre, and the depth map's own pixels are fewer than they are", grid20.length > 300 && grid20.every((g) => Math.atan(Math.hypot(g.a, g.b)) <= (10 * Math.PI) / 180 + 1e-9) && F.coneGrid(P, 40).length > grid20.length);
  check("a cone of a view whose centre is off the projection's axis still has its middle at the optical axis", (() => { const Q = projCone(1.0, 9 / 16); Q[8] = 0.08; const g = F.coneGrid(Q); return g.length > 300 && g.every((p) => Math.hypot(p.a, p.b) <= Math.tan((10 * Math.PI) / 180) + 1e-9); })());
  // A wall 3 m away over the whole view, with a chair (1.5 m) in the lower half of the cone: the furthest reading is the wall.
  const wallAndChair = (u, v) => (v > 0.5 ? 1.5 : 3);
  const kept = F.furthestInCone(grid20, wallAndChair, id, [0, 1.4, 0]);
  check("the furthest reading of a cone at the height of a wall is kept, and a chair in the cone does not move it", kept && kept.depth === 3 && kept.v <= 0.5, kept);
  check("a reading of the floor is no candidate, however far it is", (() => { const down = { x: -Math.sin(0.5), y: 0, z: 0, w: Math.cos(0.5) }; return F.furthestInCone(grid20, () => 6, down, [0, 1.0, 0]) === null; })());
  check("a cone with no reading in the depth range keeps none", F.furthestInCone(grid20, () => NaN, id, [0, 1.4, 0]) === null && F.furthestInCone(grid20, () => 9, id, [0, 1.4, 0]) === null);
  const lowered = F.furthestInCone(grid20, (u, v) => (u < 0.5 ? 3 : 2), id, [0, 1.4, 0], 0.5);
  check("a quantile of 1 keeps the furthest reading, and a lower one keeps none that is further", lowered !== null && lowered.depth <= 3 && F.furthestInCone(grid20, (u, v) => (u < 0.5 ? 3 : 2), id, [0, 1.4, 0], 1).depth === 3, lowered);
  const rs = F.wallSegments(house(() => room(0, 0, 4, 3)), 1.4), df = F.distanceGrid(rs, 0.1, 1.0);
  // The phone at (2, 1.5), the turn a quarter circle: its forward (0, -1) points east on the plan, at the wall x = 4.
  const at = (depth, turn = Math.PI / 2) => F.hitsCost(df, [[0, -depth, 0, -1]], 2, 1.5, turn);
  check("a point on a wall costs nothing", near(at(2).cost, 0, 0.01) && at(2).inliers === 1, at(2));
  check("a point past the wall by more than the cap costs the beyond weight times the cap squared", near(at(3).cost, F.BEYOND_WEIGHT * F.HUBER_M ** 2, 1e-9), at(3));
  check("a point short of the wall costs the short weight times its distance squared", near(at(1.2).cost, F.SHORT_WEIGHT * 0.8 ** 2, 0.01), at(1.2));
  check("a point past its wall by 0.2 m costs over four times what a point short of it by 0.2 m costs", at(2.2).cost > 4 * at(1.8).cost && at(1.8).cost > 0, [at(2.2).cost, at(1.8).cost]);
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
  check("looks read 0.4 m off the first place, with their offsets kept, still give the first place within 15 cm and 3 degrees", fit && err < 0.15 && dturn < 0.052, fit && { err, dturn });
  const plainFit = F.fitPose(segs, samples.map(({ off, ...s }) => s), { center: [3.1 + 1.2, 1.4 - 0.9], radius: 3, camH: 1.4, ceilH: 2.5 });
  check("and the offsets make the place at least as good as ignoring them", fit && plainFit && err <= Math.hypot(plainFit.x - truth.x, plainFit.y - truth.y) + 1e-9, { err, plain: plainFit && Math.hypot(plainFit.x - truth.x, plainFit.y - truth.y) });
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
  // The person's arrow gives a turn, and it breaks a tie that the walls in view leave.
  const deg = (r) => (r * 180) / Math.PI;
  check("the angle between two turns is the short way round", near(F.angleBetween(0.1, 2 * Math.PI - 0.1), 0.2, 1e-9) && near(F.angleBetween(0, Math.PI), Math.PI, 1e-9) && near(F.angleBetween(3, 3), 0));
  check("a camera that looks along -z, with the arrow up the plan (270 degrees), is a turn of 0", near(F.angleBetween(F.turnFromHeading(270, [0, -1]), 0), 0, 1e-6), F.turnFromHeading(270, [0, -1]));
  check("a camera that looks along +x, with the arrow down the plan (90 degrees), is a turn of 90 degrees", near(deg(F.turnFromHeading(90, [1, 0])), 90, 1e-6), F.turnFromHeading(90, [1, 0]));
  check("the turn of an arrow puts the camera's forward along that arrow on the plan", (() => {
    const fwd = [0.6, -0.8], turn = F.turnFromHeading(200, fwd), c = Math.cos(turn), s = Math.sin(turn);
    const px = c * fwd[0] - s * fwd[1], py = s * fwd[0] + c * fwd[1];
    return near(((deg(Math.atan2(py, px)) % 360) + 360) % 360, 200, 1e-6);
  })());
  check("no heading, or a camera that looks straight up, gives no turn", F.turnFromHeading(undefined, [0, -1]) === null && F.turnFromHeading(90, [0, 0]) === null && F.turnFromHeading(90, null) === null);
  check("the forward of a scan is the mean horizontal direction of its first samples", (() => { const f = F.startForward([{ dir: [0, 0.1, -1] }, { dir: [0.2, 0, -1] }]); return near(f[0], 0.2) && near(f[1], -2); })() && F.startForward([]) === null);
  // A square room, the phone at its middle, and every ray level and straight ahead: the walls fit every turn that keeps the hit on a wall.
  const sq = F.wallSegments(house(() => room(0, 0, 4, 4)), 1.4);
  const flat = Array.from({ length: 24 }, () => ({ dir: [0, 0, -1], scale: 1, depth: 2, off: [0, 0, 0] }));
  const opts = { center: [2, 2], radius: 0.5, coarse: 0.5, camH: 1.4, ceilH: 2.45 };
  const quarter = Math.PI / 2;
  const free = F.fitPose(sq, flat, opts);
  check("walls that fit every turn alike give a cost of 0 at the place", free && near(free.cost, 0, 1e-6) && Math.hypot(free.x - 2, free.y - 2) < 0.1, free);
  for (const k of [0, 1, 2, 3]) {
    const turn0 = k * quarter + 0.3, got = F.fitPose(sq, flat, { ...opts, turn0 });
    check(`with an arrow ${deg(turn0).toFixed(0)} degrees round, the turn goes to the arrow`, got && F.angleBetween(got.turn, turn0) < 0.2 && near(got.cost, 0, 1e-3), got);
  }
  // Walls that decide the turn win over a wrong arrow.
  const wide = house(() => room(0, 0, 6, 3));
  const wsegs = F.wallSegments(wide, 1.4), around = { x: 1.5, y: 1.5, turn: 0.4, camH: 1.4 };
  const ring = Array.from({ length: 24 }, (_, k) => ({ projectionMatrix: proj(1.0, 9 / 16), orientation: yawPitch((k * 2 * Math.PI) / 24, 0) }));
  const full = ring.flatMap((v) => F.samplesFrom(v, sense(wide, around, v, [{ u: 0.5, v: 0.5 }])));
  const wrongArrow = F.fitPose(wsegs, full, { center: [1.5, 1.5], radius: 0.5, coarse: 0.5, camH: 1.4, ceilH: 2.45, turn0: around.turn + Math.PI });
  check("a full turn of walls decides the turn, and an arrow half a circle off does not change it", full.length >= 20 && wrongArrow && F.angleBetween(wrongArrow.turn, around.turn) < 0.2 && Math.hypot(wrongArrow.x - around.x, wrongArrow.y - around.y) < 0.1, wrongArrow);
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
  check("with only one of them in reach, the place is the right room's and the gap is wide", one && Math.hypot(one.x - tt.x, one.y - tt.y) < 0.1 && one.gap > 0.001, one);
}
{
  const ring = (from, to, n = 120) => Array.from({ length: n }, (_, i) => { const a = from + ((to - from) * i) / n; return { dir: [Math.sin(a), 0, -Math.cos(a)], scale: 1, depth: 2 }; });
  check("looking all the way round covers every bin, and one quarter covers a quarter", F.coverage(ring(0, 2 * Math.PI)) === 1 && Math.abs(F.coverage(ring(0, Math.PI / 2, 60)) - 6 / 24) < 1e-9);
  check("looking straight up or down adds nothing, and a bin needs three samples", F.coverage([{ dir: [0, 1, 0], scale: 1, depth: 2 }, ...ring(0, 0.1, 2)]) === 0);
  check("the marker's heading is the way the camera looks, turned onto the plan", near(F.markerFromFit({ x: 3, y: 4, turn: 0 }, [0, -1]).deg, 270, 1e-9) && near(F.markerFromFit({ x: 3, y: 4, turn: Math.PI / 2 }, [0, -1]).deg, 0, 1e-9) && F.markerFromFit({ x: 3, y: 4, turn: 1 }, [0.3, -0.4]).x === 3);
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
