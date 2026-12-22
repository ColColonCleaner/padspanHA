// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The house fitted to the phone's tracking frame from what its depth sensor sees (T0389 A318, A336): each depth sample is a point on
// a wall, in the tracking frame, at the place where the phone's own tracking says that the phone stood when it read the sample. The
// points lie on the walls of the 3D house when the house is moved onto the tracking frame by the right rigid move on the plan, so the
// unknowns are the place (x, y) of the scan's first place on the plan and the turn between the tracking frame and the house's. The phone
// need not stay where it began: the tracking gives how it moved. The tracking gives which way is up (local-floor) too, so the height is
// known. No DOM and no three.js here: node tests it on a house of known walls and distances that a script makes.
//
// The depth that WebXR gives is the distance from the camera plane, not the length of the ray (WebXR Depth Sensing Module,
// section 4 "Interpreting the results"; mirror in docs/webxr-depth-sensing). A sample therefore keeps the factor between them.

const TAU = Math.PI * 2;
const NEIGHBOURS = [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => [-1, 0, 1].map((c) => [a, b, c]))).filter(([a, b, c]) => a || b || c);
export const MAX_DEPTH_M = 5;            // a depth over this is not used: ARCore's depth is most accurate from 0.5 m to about 5 m, and its error grows with the distance
export const MIN_DEPTH_M = 0.5;
export const HUBER_M = 0.5;              // a residual over this counts as this, so a chair or a door that is not in the model does not rule

/** The walls of the house at one height, as 2D segments [x1, y1, x2, y2, ...] in the plan's metres: each triangle of the house that is
 *  steep (its normal's up part under 0.5) and that the plane z = zc cuts gives the segment where it cuts. pos holds 9 numbers a
 *  triangle, in the house's frame (x, plan y, z up). */
export function wallSegments(pos, zc) {
  const out = [];
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const z0 = pos[i + 2], z1 = pos[i + 5], z2 = pos[i + 8];
    if ((z0 > zc && z1 > zc && z2 > zc) || (z0 < zc && z1 < zc && z2 < zc)) continue;
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = z1 - z0, vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = z2 - z0;
    const nz = ux * vy - uy * vx, n = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, nz);
    if (!(n > 1e-12) || Math.abs(nz) / n > 0.5) continue;
    // Where the plane cuts the triangle: the vertices that lie on it, and the crossings of the edges that go from one side to the other.
    const pts = [];
    for (let a = 0; a < 3; a++) {
      const ia = i + 3 * a, ib = i + 3 * ((a + 1) % 3), za = pos[ia + 2], zb = pos[ib + 2];
      if (za === zc) pts.push([pos[ia], pos[ia + 1]]);
      else if ((za - zc) * (zb - zc) < 0) {
        const t = (zc - za) / (zb - za);
        pts.push([pos[ia] + (pos[ib] - pos[ia]) * t, pos[ia + 1] + (pos[ib + 1] - pos[ia + 1]) * t]);
      }
    }
    if (pts.length >= 2 && Math.hypot(pts[0][0] - pts[1][0], pts[0][1] - pts[1][1]) > 1e-4) out.push(pts[0][0], pts[0][1], pts[1][0], pts[1][1]);
  }
  return Float32Array.from(out);
}

export const RAYS = 120;                 // the azimuths of a range map, 3 degrees apart

/** The walls in a grid of square cells (cell metres), each cell holding the segments whose box touches it, so that a ray looks at the
 *  few walls along its way and not at every wall of the house. */
export function buildIndex(segs, cell = 1) {
  const grid = new Map();
  for (let s = 0, n = 0; s + 3 < segs.length; s += 4, n++) {
    const x0 = Math.floor(Math.min(segs[s], segs[s + 2]) / cell), x1 = Math.floor(Math.max(segs[s], segs[s + 2]) / cell);
    const y0 = Math.floor(Math.min(segs[s + 1], segs[s + 3]) / cell), y1 = Math.floor(Math.max(segs[s + 1], segs[s + 3]) / cell);
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) { const key = `${i},${j}`; (grid.get(key) || grid.set(key, []).get(key)).push(n); }
  }
  return { segs, cell, grid, stamp: new Int32Array(segs.length / 4), tick: 0 };
}

/** The distance from (x, y) along each of RAYS azimuths (azimuth k is atan2(dy, dx) = k * TAU / RAYS) to the nearest wall of the index,
 *  or Infinity. The ray walks from cell to cell until a wall is nearer than the next cell. */
export function rangeMapIndexed(idx, x, y, rays = RAYS, maxRange = 40) {
  const { segs, cell, grid, stamp } = idx, out = new Float32Array(rays).fill(Infinity);
  for (let k = 0; k < rays; k++) {
    const a = (k * TAU) / rays, dx = Math.cos(a), dy = Math.sin(a);
    let ci = Math.floor(x / cell), cj = Math.floor(y / cell), best = Infinity;
    const stepI = dx > 0 ? 1 : -1, stepJ = dy > 0 ? 1 : -1;
    const tDeltaX = Math.abs(dx) > 1e-12 ? Math.abs(cell / dx) : Infinity, tDeltaY = Math.abs(dy) > 1e-12 ? Math.abs(cell / dy) : Infinity;
    let tMaxX = Math.abs(dx) > 1e-12 ? ((dx > 0 ? (ci + 1) * cell - x : x - ci * cell) / Math.abs(dx)) : Infinity;
    let tMaxY = Math.abs(dy) > 1e-12 ? ((dy > 0 ? (cj + 1) * cell - y : y - cj * cell) / Math.abs(dy)) : Infinity;
    idx.tick += 1;
    for (let guard = 0; guard < 400; guard++) {
      const list = grid.get(`${ci},${cj}`);
      if (list) {
        for (const n of list) {
          if (stamp[n] === idx.tick) continue;
          stamp[n] = idx.tick;
          const s = 4 * n, ex = segs[s + 2] - segs[s], ey = segs[s + 3] - segs[s + 1], den = dx * ey - dy * ex;
          if (Math.abs(den) < 1e-9) continue;
          const qx = segs[s] - x, qy = segs[s + 1] - y, t = (qx * ey - qy * ex) / den, u = (qx * dy - qy * dx) / den;
          if (t > 1e-4 && u >= 0 && u <= 1 && t < best) best = t;
        }
      }
      const next = Math.min(tMaxX, tMaxY);
      if (best <= next || next > maxRange) break;
      if (tMaxX < tMaxY) { ci += stepI; tMaxX += tDeltaX; } else { cj += stepJ; tMaxY += tDeltaY; }
    }
    out[k] = best;
  }
  return out;
}

/** Depth samples from a view: one for each normalized view point (u, v), top left origin, with the depth that the sensor gave.
 *  view: {projectionMatrix, orientation {x, y, z, w}}. Gives {dir: [x, y, z] the unit direction in the camera's frame, scale: the
 *  depth over the ray's length, depth}. Points with no depth, or one outside MIN..MAX, are left out. */
export function samplesFrom(view, points) {
  const P = view.projectionMatrix, { x, y, z, w } = view.orientation, out = [];
  for (const { u, v, depth } of points) {
    if (!(depth >= MIN_DEPTH_M && depth <= MAX_DEPTH_M)) continue;
    // A projection matrix gives x_ndc = P[0] * x/(-z) - P[8] for a point (x, y, z) in view space, so x/(-z) = (x_ndc + P[8]) / P[0], and the same for y with P[5] and P[9].
    const a = ((2 * u - 1) + P[8]) / P[0], b = ((1 - 2 * v) + P[9]) / P[5], n = Math.hypot(a, b, 1);
    const vx = a / n, vy = b / n, vz = -1 / n;
    // The unit quaternion turns the view's direction into the camera frame's.
    const tx = 2 * (y * vz - z * vy), ty = 2 * (z * vx - x * vz), tz = 2 * (x * vy - y * vx);
    out.push({ dir: [vx + w * tx + (y * tz - z * ty), vy + w * ty + (z * tx - x * tz), vz + w * tz + (x * ty - y * tx)], scale: 1 / n, depth });
  }
  return out;
}

/** The points that the depth samples hit on the walls, each as [x, z] in the tracking frame less the scan's first place. A sample's place
 *  is its offset `off`, which the session's own tracking gives, so the phone need not stay where it began: the ray starts at the place
 *  that the phone had when the sample was read, and its length is the depth over the sample's scale. A point of the floor, of the
 *  ceiling or of any height outside the wall band is left out: the phone's height over the floor is known, so those points say nothing
 *  of the place. camH: the phone's height over the floor at the scan's first place. ceilH: the height of the ceiling over the floor. */
export function wallHits(samples, camH, ceilH, margin = 0.3) {
  const out = [];
  for (const sm of samples) {
    const len = sm.depth / sm.scale, off = sm.off || [0, 0, 0], flat = Math.hypot(sm.dir[0], sm.dir[2]);
    const height = camH + off[1] + sm.dir[1] * len;
    if (height < margin || height > ceilH - margin || flat < 0.1) continue;
    // The point, the unit direction of its ray on the plan (a point short of its wall has the wall ahead of it along the ray), and the
    // place of the camera that read it, in the same frame: the camera sees the point only if the ray between them crosses no wall.
    out.push([off[0] + sm.dir[0] * len, off[2] + sm.dir[2] * len, sm.dir[0] / flat, sm.dir[2] / flat, off[0], off[2], sm.t]);
  }
  return out;
}

export const LINE_DEG = 20;             // the scan reads a vertical line of points down the middle of the view, over this full angle ...
export const LINE_POINTS = 15;          // ... as this many points, evenly spaced in angle from the lowest to the highest

/** The line of points that a scan reads each look: LINE_POINTS points on the vertical line through the camera's optical axis, from
 *  `coneDeg / 2` degrees below it to the same above it. Each is {u, v, a, b, n}: its place in normalized view coordinates (top left
 *  origin), and its ray's view-space direction (a, b, -1) / n. P is the view's projection matrix. A reading of the floor, of a wall or
 *  of the ceiling is each kept: the walls place the house on the plan, and the ceiling's height tells the floors apart. */
export function lineGrid(P, coneDeg = LINE_DEG, count = LINE_POINTS) {
  const half = Math.tan((coneDeg * Math.PI) / 360), out = [];
  for (let k = 0; k < count; k++) {
    // The view's y runs from the top: v = 0 is the top, so the first point is the highest.
    const b = half * (1 - (2 * k) / (count - 1)), a = 0, u = (1 - P[8]) / 2, v = (1 + P[9] - b * P[5]) / 2;
    out.push({ u, v, a, b, n: Math.hypot(a, b, 1) });
  }
  return out;
}

export const FLOOR_BIN_M = 0.04;          // the floor's height is found in bins of this size
export const FLOOR_MIN_SLOPE_SPAN = 0.15; // a look reads the floor where its points at one height span this much of the ray's slope (about 9 degrees)
export const FLOOR_MIN_LOOKS = 10;       // the floor is confident when this many looks read it ...
export const FLOOR_MAX_SPREAD_M = 0.05;   // ... within this spread of heights (the standard deviation) ...
export const FLOOR_MIN_EXTENT_M = 0.6;    // ... from views that differ by at least this much (a turn of the heading, taken at 3 m, or the phone's travel), so that a phone held still does not count ...
export const FLOOR_MIN_HEIGHT_M = 0.4, FLOOR_MAX_HEIGHT_M = 2.0;   // ... and the phone's height over it is one that a hand can hold

/** The floor's height in the tracking frame, from the readings that look down, and how sure it is. The AR session says that its floor is at
 *  height 0 (local-floor), but the session's own estimate can be off by a hand's width, which lifts or sinks the house. A reading that
 *  looks down by more than about 10 degrees, within range, gives a point at a height; the floor is the lowest cluster of heights that
 *  many looks agree on, as the lowest flat surface: a table top or a bed is higher. The agreement of looks is the confidence that the
 *  session itself does not give. startY: the camera's height at the scan's first place. Returns {y, height, looks, spread, extent,
 *  confident}; y is null with no downward reading. */
export function floorEstimate(samples, startY) {
  const bins = new Map();
  samples.forEach((sm, i) => {
    if (!(sm.dir[1] < -0.17)) return;
    const len = sm.depth / sm.scale, off = sm.off || [0, 0, 0], y = startY + off[1] + sm.dir[1] * len;
    const k = Math.round(y / FLOOR_BIN_M);
    let b = bins.get(k);
    if (!b) bins.set(k, (b = []));
    b.push({ y, look: sm.t ?? `s${i}`, slope: sm.dir[1], azimuth: Math.atan2(sm.dir[0], -sm.dir[2]), ox: off[0], oz: off[2], x: off[0] + sm.dir[0] * len, z: off[2] + sm.dir[2] * len });
  });
  if (!bins.size) return { y: null, height: null, looks: 0, spread: null, extent: 0, confident: false };
  const group = (k) => [...(bins.get(k - 1) || []), ...(bins.get(k) || []), ...(bins.get(k + 1) || [])];
  // A look counts for a height only where its points at that height span a range of slopes (FLOOR_MIN_SLOPE_SPAN): a wall that a point
  // reads at a fixed slope gives one height again and again as the phone turns, like a floor, but the point's neighbours at other slopes
  // lie at other heights, farther apart the farther the wall is.
  const looksOf = (k) => {
    const per = new Map();
    for (const p of group(k)) { const r = per.get(p.look) || [Infinity, -Infinity]; per.set(p.look, [Math.min(r[0], p.slope), Math.max(r[1], p.slope)]); }
    return [...per.values()].filter((r) => r[1] - r[0] >= FLOOR_MIN_SLOPE_SPAN).length;
  };
  const keys = [...bins.keys()].sort((a, b) => a - b);
  const bestLooks = Math.max(...keys.map(looksOf));
  const floorKey = keys.find((k) => looksOf(k) >= Math.max(6, 0.4 * bestLooks));
  if (floorKey === undefined) return { y: null, height: null, looks: bestLooks, spread: null, extent: 0, confident: false };
  const pts = group(floorKey), ys = pts.map((p) => p.y).sort((a, b) => a - b), median = ys[Math.floor(ys.length / 2)];
  const mean = ys.reduce((a, b) => a + b, 0) / ys.length, spread = Math.sqrt(ys.reduce((a, b) => a + (b - mean) ** 2, 0) / ys.length);
  // The views that read the floor must differ: the heading turns by FLOOR_MIN_TURN_DEG, or the phone moves by FLOOR_MIN_MOVE_M. A phone
  // held still reads the same floor again and again, which says nothing of whether the depth is right. `extent` is the larger of the two,
  // as a number that the threshold FLOOR_MIN_EXTENT_M checks: the heading's turn in metres at 3 m, or the phone's travel.
  const azs = pts.map((p) => p.azimuth), oxs = pts.map((p) => p.ox), ozs = pts.map((p) => p.oz);
  const turned = (Math.max(...azs) - Math.min(...azs)) * 3, moved = Math.max(Math.max(...oxs) - Math.min(...oxs), Math.max(...ozs) - Math.min(...ozs));
  const extent = Math.max(turned, moved);
  const looks = looksOf(floorKey), height = startY - median;
  return { y: median, height, looks, spread, extent, confident: looks >= FLOOR_MIN_LOOKS && spread <= FLOOR_MAX_SPREAD_M && extent >= FLOOR_MIN_EXTENT_M && height >= FLOOR_MIN_HEIGHT_M && height <= FLOOR_MAX_HEIGHT_M };
}

export const CONSENSUS_CELL_M = 0.15;   // the hits are sorted into cells of this size in the tracking frame ...
export const CONSENSUS_MIN = 2;          // ... and a hit stays only where at least this many looks reached its cell: a flying pixel or a misregistered reading is alone
export const CONSENSUS_KEEP = 0.4;       // a scan with fewer of its hits agreeing than this share has no repeated looks (a fast spin), and keeps all its hits

/** The hits that agree: the wall hits (wallHits) in cells of CONSENSUS_CELL_M in the tracking frame, less the hits in a cell that fewer
 *  than CONSENSUS_MIN looks reached, and less the hits in a cell that rays pass through (see the carving below). A hit's look is its time `t` (the line's points of one look share it, and fall in the same cell
 *  where the wall is flat, so they count once). A surface that the camera reads again and again, as the phone moves slowly, fills the
 *  same cells at many looks; a flying pixel or a misregistered reading fills one cell once. The cells need no pose, so this runs before
 *  the fit. A hit with no time counts as its own look. With fewer than 8 hits left, or under CONSENSUS_KEEP of them, all hits stay. */
export function consensusHits(hits, cell = CONSENSUS_CELL_M, min = CONSENSUS_MIN) {
  const looks = new Map(), through = new Map(), cellOf = (x, z) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  const add = (map, k, look) => { let set = map.get(k); if (!set) map.set(k, (set = new Set())); set.add(look); };
  hits.forEach((h, i) => {
    const look = h[6] ?? `hit${i}`, k = cellOf(h[0], h[1]);
    add(looks, k, look);
    // The ray from the camera to the hit passes through the cells between them, except the last stretch before the hit. A cell that
    // rays pass through is no surface: a wall that a ray crosses was no wall there, and the hit on it was a near reading.
    const cx = h[4] ?? 0, cz = h[5] ?? 0, dx = h[0] - cx, dz = h[1] - cz, len = Math.hypot(dx, dz), steps = Math.floor((len - CARVE_END_M) / (cell / 2));
    for (let s = 1; s <= steps; s++) {
      const kk = cellOf(cx + (dx * s * cell) / (2 * len), cz + (dz * s * cell) / (2 * len));
      if (kk !== k) add(through, kk, look);
    }
  });
  // A cell stays where at least `min` looks reached it, and no more than CARVE_RATIO times as many looks saw through it (at least
  // CARVE_MIN of them).
  const stands = (k) => { const seen = looks.get(k).size, saw = (through.get(k) || { size: 0 }).size; return seen >= min && !(saw >= CARVE_MIN && saw > CARVE_RATIO * seen); };
  const kept = hits.filter((h) => stands(cellOf(h[0], h[1])));
  return kept.length >= 8 && kept.length >= CONSENSUS_KEEP * hits.length ? kept : hits;
}
export const CARVE_END_M = 0.3;           // the last stretch of a ray before its hit does not carve: the hit's own cell and its neighbours
export const CARVE_MIN = 3;               // a cell needs this many looks that saw through it to be dropped ...
export const CARVE_RATIO = 2;             // ... and more than this many times as many looks as saw it as a surface

/** At most `max` of the items, an even pick of them. */
export function evenPick(items, max) {
  if (items.length <= max) return items;
  const out = [];
  for (let i = 0; i < max; i++) out.push(items[Math.floor((i * items.length) / max)]);
  return out;
}

export const SHORT_WEIGHT = 0.25;      // the price of a point that lies short of its wall: a chair, a person or a poor reading puts a point inside the room ...
export const BEYOND_WEIGHT = 1;          // ... and the price of a point that lies past its wall: a window or a wall of the model that is out of place puts a point there, so the price is no more than a plain squared distance
export const BEYOND_SLACK_M = 0.05;      // a point past its wall by under this is the sensor's noise and the model's error, and costs nothing

/** How well the hits lie in the house, lower is better: the plan's walls are the distance grid df, the tracking frame's first place is at
 *  (x, y) on the plan, and the tracking frame is turned by `turn` radians onto the plan. A depth sample lies inside the space, and
 *  short of its wall where furniture, a person or a poor reading stops the ray. So a point short of its wall costs little
 *  (SHORT_WEIGHT, capped at the grid's reach), and a point past its wall costs its distance squared (BEYOND_WEIGHT, capped at HUBER_M).
 *  The wall that a point is short of lies ahead of it along its ray.
 *
 *  A camera cannot see through a wall. With `map`, the range map of the place (rangeMapIndexed), a point that lies farther from the place
 *  than the first wall along its direction, by more than a margin that grows with the distance, is a hidden point: the ray that read it
 *  would have crossed that wall. Each hidden point costs VISIBILITY_PENALTY, so a place that faces a wall with the points beyond it never
 *  wins. The check takes the place of the first place, and leaves out the phone's small circling, which the fit's refinement checks. */
export const VISIBILITY_PENALTY = 0.25;
export function hitsCost(df, hits, x, y, turn, map = null) {
  const c = Math.cos(turn), s = Math.sin(turn), step = df.cell;
  let cost = 0, inliers = 0, hidden = 0;
  for (const [rx, rz, ux, uz, ox = 0, oz = 0] of hits) {
    const px = x + c * rx - s * rz, py = y + s * rx + c * rz, d = distanceAt(df, px, py);
    if (d < 0.15) inliers += 1;
    if (map) {
      const dx = px - x, dy = py - y, dist = Math.hypot(dx, dy);
      if (dist > 0.5) {
        // The margin grows with the distance (the range map's bins are 3 degrees wide) and with the camera's offset from the place.
        const f = ((((Math.atan2(dy, dx) % TAU) + TAU) % TAU) / TAU) * map.length, k = Math.floor(f) % map.length;
        if (dist > Math.max(map[k], map[(k + 1) % map.length]) + 0.25 + 0.05 * dist + Math.hypot(ox, oz)) hidden += 1;
      }
    }
    if (d < 0.02) continue;
    // A point outside the grid lies far outside the house: it is past every wall.
    if (d === Infinity) { cost += BEYOND_WEIGHT * HUBER_M * HUBER_M; continue; }
    // The distance grows away from the wall, so the wall lies the other way along the grid's slope. Where the grid is flat (the cap),
    // no wall is near, and the point counts as short.
    const gx = distanceAt(df, px + step, py) - distanceAt(df, px - step, py), gy = distanceAt(df, px, py + step) - distanceAt(df, px, py - step);
    const ux2 = c * ux - s * uz, uy2 = s * ux + c * uz, ahead = !Number.isFinite(gx + gy) || (gx === 0 && gy === 0) || -(gx * ux2 + gy * uy2) > 0;
    if (ahead) cost += SHORT_WEIGHT * d * d;
    else { const over = Math.min(Math.max(d - BEYOND_SLACK_M, 0), HUBER_M); cost += BEYOND_WEIGHT * over * over; }
  }
  return { cost: cost / hits.length + (VISIBILITY_PENALTY * hidden) / hits.length, inliers, hidden };
}

/** The place and the turn at which the hits lie best on the house's walls: the house is fitted to the tracking frame, as a rigid move
 *  on the plan, and the phone's own place is no unknown. opts: {box: [x0, y0, x1, y1] the area searched, in the plan's metres, center: [x, y]
 *  the point that the price of distance counts from, prior (cost for each m squared from the centre, 0 for none), coarse (m), camH,
 *  ceilH, k (candidates refined), inside(x, y) (a place is a candidate only where it is true, such as inside a room's outline), consensus
 *  (true: keep only the hits that several looks reached, consensusHits), maxHits (default 400)}. With no
 *  box, the area is the square of `radius` (default 7 m) round the centre. Returns {x, y,
 *  turn (rad), cost, inliers, n, gap} or null with fewer than 8 hits on the walls. (x, y) is where the scan's first place lies on the
 *  plan, and `turn` turns the tracking frame onto the plan. gap is the best other fit's cost less the best's, for a place at least 1 m
 *  from it: where it is small, two places explain the walls alike (a room with a twin), and the answer should not be trusted. `segs` are
 *  the house's walls at the camera's height (wallSegments). */
export function* fitPoseSteps(segs, samples, opts) {
  const { center, radius = 7, coarse = 0.5, camH = 1.4, ceilH = 2.45, k = 12, prior = PRIOR_PER_M2, inside = null } = opts;
  const box = opts.box || [center[0] - radius, center[1] - radius, center[0] + radius, center[1] + radius];
  // The hits that agree, and at most maxHits of them (default 400), spread over the scan: the work grows with their number.
  const all = wallHits(samples || [], camH, ceilH);
  if (all.length < 8) return null;
  const hits = evenPick(opts.consensus ? consensusHits(all) : all, opts.maxHits || 400);
  const df = opts.df || distanceGrid(segs, 0.05, 1.0), index = buildIndex(segs);
  // The range map of a place, made once for each place that is tried: the walls' distance along each direction, for the visibility of the points.
  const maps = new Map();
  const mapAt = (x, y) => { const key = `${x.toFixed(4)},${y.toFixed(4)}`; let m = maps.get(key); if (!m) { m = rangeMapIndexed(index, x, y); maps.set(key, m); } return m; };
  // The score is the cost, and a small price for the distance from the centre: where two places explain the walls alike, the one
  // nearer the centre is the more likely, and the fit never refuses a place for want of a good enough match.
  const score = (cost, x, y) => cost + prior * ((x - center[0]) ** 2 + (y - center[1]) ** 2);
  const cands = [];
  const turns = 60;
  for (let x = box[0]; x <= box[2] + 1e-9; x += coarse) {
    for (let y = box[1]; y <= box[3] + 1e-9; y += coarse) {
      if (distanceAt(df, x, y) < 0.2 || (inside && !inside(x, y))) continue;   // inside a wall, or outside every room
      let best = null;
      const map = mapAt(x, y);
      for (let i = 0; i < turns; i++) {
        const turn = (i * TAU) / turns, r = hitsCost(df, hits, x, y, turn, map);
        if (!best || r.cost < best.cost) best = { x, y, turn, ...r };
      }
      best.score = score(best.cost, x, y);
      cands.push(best);
      yield;                                                // a pause point: a driver that keeps the page responsive may wait here
    }
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.score - b.score);
  // The best few places that are not the same place: the next best candidate beside a good one is only that one's neighbour.
  const picked = [];
  for (const c of cands) {
    if (picked.every((o) => Math.hypot(c.x - o.x, c.y - o.y) >= 0.8)) picked.push(c);
    if (picked.length >= k) break;
  }
  // Refine each: a finer place and a finer turn, kept only where they lower the score.
  const refined = [];
  for (const c0 of picked) {
    let cur = c0, stepM = coarse / 2, stepT = TAU / turns / 2;
    for (let round = 0; round < 4; round++) {
      let improved = true;
      while (improved) {
        improved = false;
        // The 26 neighbours of the pose in place, place and turn, so that a narrow valley that runs across the axes is followed.
        for (const [ix, iy, it] of NEIGHBOURS) {
          yield;
          const x = cur.x + ix * stepM, y = cur.y + iy * stepM, turn = cur.turn + it * stepT;
          if (distanceAt(df, x, y) < 0.2 || (inside && !inside(x, y))) continue;
          const r = hitsCost(df, hits, x, y, turn, mapAt(x, y)), s = score(r.cost, x, y);
          if (s < cur.score - 1e-9) { cur = { x, y, turn, ...r, score: s }; improved = true; }
        }
      }
      stepM /= 2; stepT /= 2;
    }
    refined.push(cur);
  }
  refined.sort((a, b) => a.score - b.score);
  const best = refined[0];
  // The gap is in the cost, without the price of the distance from the guess: it says how much better the walls fit here than at the
  // best other place, and so how sure the answer is.
  const far = refined.filter((c) => Math.hypot(c.x - best.x, c.y - best.y) >= 1.0);
  const gap = far.length ? Math.max(0, Math.min(...far.map((c) => c.cost)) - best.cost) : Infinity;
  return { x: best.x, y: best.y, turn: ((best.turn % TAU) + TAU) % TAU, cost: best.cost, inliers: best.inliers, n: hits.length, gap, hidden: best.hidden };
}
/** Runs a generator of pause points to its end, and gives its result. */
export function drain(gen) {
  let r = gen.next();
  while (!r.done) r = gen.next();
  return r.value;
}
/** Runs a generator of pause points to its end without holding the page: after each `budgetMs` of work it waits with `pause()`, which
 *  gives the browser a turn for its frames. Gives the generator's result. */
export async function drainAsync(gen, pause, budgetMs = 8, now = () => Date.now()) {
  let t0 = now(), r = gen.next();
  while (!r.done) {
    if (now() - t0 >= budgetMs) { await pause(); t0 = now(); }
    r = gen.next();
  }
  return r.value;
}
export const fitPose = (segs, samples, opts) => drain(fitPoseSteps(segs, samples, opts));
export const PRIOR_PER_M2 = 0.0004;    // the price of a metre squared from the guess, in the cost's units (m squared of residual)

/** The box [x0, y0, x1, y1] that holds the segments [x1, y1, x2, y2, ...], in the plan's metres. */
export function boxOf(segs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < segs.length; i += 2) { x0 = Math.min(x0, segs[i]); x1 = Math.max(x1, segs[i]); y0 = Math.min(y0, segs[i + 1]); y1 = Math.max(y1, segs[i + 1]); }
  return [x0, y0, x1, y1];
}

/** The point cloud that the depth samples make: each sample is a point on a ray from the camera at `origin` ([x, y, z] in the
 *  camera's frame), at the ray's length, which is the depth over the sample's scale. A Float32Array of x, y, z in the camera's frame. */
export function cloudOf(samples, origin) {
  const out = new Float32Array(samples.length * 3);
  samples.forEach((s, i) => {
    const t = s.depth / s.scale;
    out[3 * i] = origin[0] + s.dir[0] * t; out[3 * i + 1] = origin[1] + s.dir[1] * t; out[3 * i + 2] = origin[2] + s.dir[2] * t;
  });
  return out;
}

/** How much of the way round the samples cover: the share of 24 bins of 15 degrees in the camera's frame that hold at least 3 samples. */
export function coverage(samples, binDeg = 15, minPerBin = 3) {
  const n = Math.round(360 / binDeg), count = new Array(n).fill(0);
  for (const s of samples) {
    const h = Math.hypot(s.dir[0], s.dir[2]);
    if (h < 0.3) continue;
    count[Math.floor(((((Math.atan2(s.dir[0], -s.dir[2]) * 180) / Math.PI) % 360) + 360) % 360 / binDeg) % n] += 1;
  }
  return count.filter((c) => c >= minPerBin).length / n;
}

/** How far to trust a fit: "sure", "unsure" (another place, at least a metre away, explains the walls about as well) or "weak" (under
 *  half the samples agree with the walls). */
export function verdictOf(fit) {
  if (!fit || fit.inliers < 0.5 * fit.n) return "weak";
  return fit.gap < UNSURE_GAP ? "unsure" : "sure";
}
export const UNSURE_GAP = 0.002;

// ── the AR surface tools: the walls as the session's detected planes ──
// The session's plane detection gives each wall as one flat surface with its own pose, which is steadier than single depth readings:
// a chair or a person adds no plane, and a wall's many readings are one plane. The match below sets the vertical planes' lines against the
// house's walls at the camera's height.

/** The line of a vertical plane on the floor plan: {a: [x, z], b: [x, z], y0, y1, len, angle}, in the frame of the plane's own pose
 *  (the camera's frame), or null for a plane that is not upright or is short. transform: {position {x, y, z}, orientation {x, y, z, w}};
 *  polygon: points {x, z} in the plane's space, whose y axis is its normal (WebXR Plane Detection Module). */
export function planeSegment(transform, polygon, minLen = 0.5) {
  const { x: qx, y: qy, z: qz, w: qw } = transform.orientation, P = transform.position;
  const rot = (x, y, z) => {
    const tx = 2 * (qy * z - qz * y), ty = 2 * (qz * x - qx * z), tz = 2 * (qx * y - qy * x);
    return [x + qw * tx + (qy * tz - qz * ty), y + qw * ty + (qz * tx - qx * tz), z + qw * tz + (qx * ty - qy * tx)];
  };
  const normal = rot(0, 1, 0);
  if (Math.abs(normal[1]) > 0.25 || !polygon || polygon.length < 2) return null;        // the normal of an upright plane lies flat
  const pts = polygon.map((p) => { const r = rot(p.x, 0, p.z); return [r[0] + P.x, r[1] + P.y, r[2] + P.z]; });
  // The plane's direction on the floor plan: across its normal.
  const ux = -normal[2], uz = normal[0], un = Math.hypot(ux, uz) || 1, dx = ux / un, dz = uz / un;
  let lo = Infinity, hi = -Infinity, y0 = Infinity, y1 = -Infinity, cx = 0, cz = 0;
  for (const p of pts) { const s = p[0] * dx + p[2] * dz; lo = Math.min(lo, s); hi = Math.max(hi, s); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); cx += p[0]; cz += p[2]; }
  cx /= pts.length; cz /= pts.length;
  const mid = cx * dx + cz * dz, off = [cx - mid * dx, cz - mid * dz];                  // the line's offset across its direction
  if (hi - lo < minLen) return null;
  return { a: [off[0] + lo * dx, off[1] + lo * dz], b: [off[0] + hi * dx, off[1] + hi * dz], y0, y1, len: hi - lo, angle: Math.atan2(dz, dx) };
}

/** A grid of the distance to the nearest wall, in metres and capped at maxD: {grid, w, h, x0, y0, cell}. segs are the walls
 *  [x1, y1, x2, y2, ...] on the plan. A distance transform on the grid (two passes), so that a look-up is one read. */
export function distanceGrid(segs, cell = 0.1, maxD = 1.0, margin = 2.0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i + 1 < segs.length; i += 2) { x0 = Math.min(x0, segs[i]); x1 = Math.max(x1, segs[i]); y0 = Math.min(y0, segs[i + 1]); y1 = Math.max(y1, segs[i + 1]); }
  if (!Number.isFinite(x0)) return { grid: new Float32Array(1).fill(maxD), w: 1, h: 1, x0: 0, y0: 0, cell };
  x0 -= margin; y0 -= margin; x1 += margin; y1 += margin;
  const w = Math.ceil((x1 - x0) / cell) + 1, h = Math.ceil((y1 - y0) / cell) + 1, grid = new Float32Array(w * h).fill(maxD);
  for (let s = 0; s + 3 < segs.length; s += 4) {
    const len = Math.hypot(segs[s + 2] - segs[s], segs[s + 3] - segs[s + 1]), n = Math.max(1, Math.ceil(len / (cell / 2)));
    for (let k = 0; k <= n; k++) {
      const x = segs[s] + ((segs[s + 2] - segs[s]) * k) / n, y = segs[s + 1] + ((segs[s + 3] - segs[s + 1]) * k) / n;
      grid[Math.round((y - y0) / cell) * w + Math.round((x - x0) / cell)] = 0;
    }
  }
  const d1 = cell, d2 = cell * Math.SQRT2;
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v = grid[j * w + i];
      if (i > 0) v = Math.min(v, grid[j * w + i - 1] + d1);
      if (j > 0) {
        v = Math.min(v, grid[(j - 1) * w + i] + d1);
        if (i > 0) v = Math.min(v, grid[(j - 1) * w + i - 1] + d2);
        if (i < w - 1) v = Math.min(v, grid[(j - 1) * w + i + 1] + d2);
      }
      grid[j * w + i] = v;
    }
  }
  for (let j = h - 1; j >= 0; j--) {
    for (let i = w - 1; i >= 0; i--) {
      let v = grid[j * w + i];
      if (i < w - 1) v = Math.min(v, grid[j * w + i + 1] + d1);
      if (j < h - 1) {
        v = Math.min(v, grid[(j + 1) * w + i] + d1);
        if (i < w - 1) v = Math.min(v, grid[(j + 1) * w + i + 1] + d2);
        if (i > 0) v = Math.min(v, grid[(j + 1) * w + i - 1] + d2);
      }
      grid[j * w + i] = v;
    }
  }
  return { grid, w, h, x0, y0, cell };
}
export const distanceAt = (df, x, y) => {
  const i = Math.round((x - df.x0) / df.cell), j = Math.round((y - df.y0) / df.cell);
  return i < 0 || j < 0 || i >= df.w || j >= df.h ? Infinity : df.grid[j * df.w + i];
};

/** The place and the turn at which the planes' lines lie best on the walls. planes: [{a, b, len, angle}] from planeSegment, in the camera's
 *  frame relative to the camera; segs: the walls on the plan; opts: {center, radius, step, k, prior, cap}. {x, y, turn, cost, inliers, n,
 *  gap} for the camera's place, or null with under two planes or under 3 m of them. The turn comes first, from the directions of the walls,
 *  and then the place is searched for each of the best turns. */
export function* fitPlanesSteps(segs, planes, opts) {
  const { center, radius = 7, step = 0.25, k = 6, prior = PRIOR_PER_M2, cap = 0.5 } = opts;
  const total = (planes || []).reduce((a, p) => a + p.len, 0);
  if (!planes || planes.length < 2 || total < 3) return null;
  const df = opts.df || distanceGrid(segs);
  // The sample points of the planes: every 0.15 m of each line, relative to the camera.
  const pts = [];
  for (const p of planes) {
    const n = Math.max(1, Math.ceil(p.len / 0.15));
    for (let i = 0; i <= n; i++) pts.push([p.a[0] + ((p.b[0] - p.a[0]) * i) / n, p.a[1] + ((p.b[1] - p.a[1]) * i) / n]);
  }
  // The turns: the walls' directions, mod a half turn, against the planes' directions.
  const hist = new Float32Array(180);
  for (let s = 0; s + 3 < segs.length; s += 4) {
    const len = Math.hypot(segs[s + 2] - segs[s], segs[s + 3] - segs[s + 1]);
    const a = ((Math.atan2(segs[s + 3] - segs[s + 1], segs[s + 2] - segs[s]) * 180) / Math.PI + 180) % 180;
    for (let d = -3; d <= 3; d++) hist[(((Math.round(a) + d) % 180) + 180) % 180] += len * (1 - Math.abs(d) / 4);
  }
  const turns = [];
  for (let deg = 0; deg < 360; deg += 2) {
    const th = (deg * Math.PI) / 180;
    let sc = 0;
    for (const p of planes) sc += p.len * hist[Math.round(((((p.angle + th) * 180) / Math.PI) % 180 + 180) % 180) % 180];
    turns.push([sc, th]);
  }
  turns.sort((a, b) => b[0] - a[0]);
  const cost = (x, y, th) => {
    const c = Math.cos(th), s = Math.sin(th);
    let sum = 0, inl = 0;
    for (const q of pts) {
      const d = Math.min(distanceAt(df, x + c * q[0] - s * q[1], y + s * q[0] + c * q[1]), cap);
      sum += d * d;
      if (d < 0.15) inl += 1;
    }
    return { cost: sum / pts.length, inliers: inl };
  };
  const score = (r, x, y) => r.cost + prior * ((x - center[0]) ** 2 + (y - center[1]) ** 2);
  const cands = [];
  for (const [, th] of turns.slice(0, 24)) {
    let best = null;
    for (let x = center[0] - radius; x <= center[0] + radius + 1e-9; x += step) {
      yield;                                                // a pause point for a driver that keeps the page responsive
      for (let y = center[1] - radius; y <= center[1] + radius + 1e-9; y += step) {
        const r = cost(x, y, th), s = score(r, x, y);
        if (!best || s < best.score) best = { x, y, turn: th, ...r, score: s };
      }
    }
    if (best) cands.push(best);
  }
  cands.sort((a, b) => a.score - b.score);
  const picked = [];
  for (const c of cands) {
    if (picked.every((o) => Math.hypot(c.x - o.x, c.y - o.y) >= 0.8 || Math.abs(Math.sin((c.turn - o.turn) / 2)) > 0.1)) picked.push(c);
    if (picked.length >= k) break;
  }
  const refined = [];
  for (const c0 of picked) {
    let cur = c0, sm = step / 2, st = (2 * Math.PI) / 360;
    for (let round = 0; round < 4; round++) {
      let improved = true;
      while (improved) {
        improved = false;
        for (const [ix, iy, it] of NEIGHBOURS) {
          yield;
          const x = cur.x + ix * sm, y = cur.y + iy * sm, turn = cur.turn + it * st, r = cost(x, y, turn), s = score(r, x, y);
          if (s < cur.score - 1e-9) { cur = { x, y, turn, ...r, score: s }; improved = true; }
        }
      }
      sm /= 2; st /= 2;
    }
    refined.push(cur);
  }
  refined.sort((a, b) => a.score - b.score);
  const best = refined[0], far = refined.filter((c) => Math.hypot(c.x - best.x, c.y - best.y) >= 1.0);
  const gap = far.length ? Math.max(0, Math.min(...far.map((c) => c.cost)) - best.cost) : Infinity;
  return { x: best.x, y: best.y, turn: ((best.turn % TAU) + TAU) % TAU, cost: best.cost, inliers: best.inliers, n: pts.length, gap };
}
export const fitPlanes = (segs, planes, opts) => drain(fitPlanesSteps(segs, planes, opts));
