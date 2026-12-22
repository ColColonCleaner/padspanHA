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
export const MAX_DEPTH_M = 3.5;          // a depth over this is not used: the depth's error grows with the distance. In two scans of a house, the voxels over 3.5 m from the phone read 7% to 8% short of the model's walls, and the nearer ones did not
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

export const GRID_DEG = 10;             // the scan reads a square grid of points round the middle of the view, over this full angle each way ...
export const GRID_SIDE = 9;             // ... as this many rows of this many points, evenly spaced: 1.25 degrees apart, which is about 3 pixels of a depth map of 160 by 90
export const GRID_SIDE_MAX = 25;        // the densest grid that a scan reads: 0.42 degrees apart, which is about 1 pixel of a depth map of 160 by 90

/** The points of a grid of `side` rows that a grid of at most `max` rows keeps, as indexes into the grid: rows and columns spread evenly,
 *  with the first and the last among them. A grid of `max` rows or fewer keeps every point. */
export function gridPick(side, max = GRID_SIDE) {
  if (side <= max) return Array.from({ length: side * side }, (_, i) => i);
  const at = Array.from({ length: max }, (_, i) => Math.round((i * (side - 1)) / (max - 1))), out = [];
  for (const r of at) for (const c of at) out.push(r * side + c);
  return out;
}

/** The depths of one look as text, for the scan's record: two characters for each point, which are its depth in whole centimetres in
 *  base 36, and "00" for a point with no reading. cm: the depths in centimetres. A depth over 12.95 m is written as 12.95 m. */
export function depthsCode(cm) {
  let s = "";
  for (let i = 0; i < cm.length; i++) { const v = Math.max(0, Math.min(1295, Math.round(cm[i]) || 0)); s += v < 36 ? `0${v.toString(36)}` : v.toString(36); }
  return s;
}
/** The depths in metres of a text that depthsCode made. */
export function depthsOf(code) {
  const out = new Array(code.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(code.substr(2 * i, 2), 36) / 100;
  return out;
}

/** One look of a scan record, as {t, q {x, y, z, w}, off [x, y, z], side, depths}: its time in the scan, the camera's turn, the camera's
 *  place less the scan's first place, its grid's count of rows, and the depth in metres at each point of that grid. A record of version 2
 *  holds each depth as a number and one grid for the whole scan. A record of version 3 holds each look's own grid and its depths as text. */
export function recordLook(rec, l) {
  const coded = typeof l[9] === "string";
  return { t: l[0], q: { x: l[1], y: l[2], z: l[3], w: l[4] }, off: [l[5], l[6], l[7]], side: coded ? l[8] : rec.grid.side, depths: coded ? depthsOf(l[9]) : l.slice(8) };
}

/** The grid of points that a scan reads each look: GRID_SIDE rows of GRID_SIDE points round the camera's optical axis, from `deg / 2`
 *  degrees to one side of it to the same to the other, each way. Each is {u, v, a, b, n}: its place in normalized view coordinates (top
 *  left origin), and its ray's view-space direction (a, b, -1) / n. P is the view's projection matrix. The rows run from the top of the
 *  view, and each row from the left. The grid is small, so that the person aims it: at a wall, and away from a mirror or a window, whose
 *  depth is that of what it reflects. A reading of the floor, of a wall or of the ceiling is each kept. */
export function lookGrid(P, deg = GRID_DEG, side = GRID_SIDE) {
  const half = Math.tan((deg * Math.PI) / 360), out = [];
  for (let r = 0; r < side; r++) {
    for (let c = 0; c < side; c++) {
      // The view's y runs from the top: v = 0 is the top, so the first row is the highest.
      const b = half * (1 - (2 * r) / (side - 1)), a = half * ((2 * c) / (side - 1) - 1);
      out.push({ u: (1 + a * P[0] - P[8]) / 2, v: (1 + P[9] - b * P[5]) / 2, a, b, n: Math.hypot(a, b, 1) });
    }
  }
  return out;
}

export const FLOOR_BIN_M = 0.04;          // the floor's height is found in bins of this size
export const FLOOR_LOOK_POINTS = 4;       // a look reads a level surface where at least this many of its points look down ...
export const FLOOR_LOOK_ANGLE_RAD = 0.08; // ... over at least this range of tilt (about half the grid's height): one row on a wall is a level line too ...
export const FLOOR_LOOK_SPREAD_M = 0.04;  // ... and lie at one height, within this spread (the standard deviation) ...
export const FLOOR_LOOK_REACH_M = 0.04;   // ... while they spread on the plan by at least this ...
export const FLOOR_LOOK_FLAT = 0.3;       // ... and their spread in height is under this share of their spread on the plan
export const FLOOR_MIN_LOOKS = 10;       // the floor is confident when this many looks read it ...
export const FLOOR_MAX_SPREAD_M = 0.05;   // ... within this spread of heights (the standard deviation) ...
export const FLOOR_MIN_EXTENT_M = 0.6;    // ... from views that differ by at least this much (a turn of the heading, taken at 3 m, or the phone's travel), so that a phone held still does not count ...
export const FLOOR_MIN_HEIGHT_M = 0.4, FLOOR_MAX_HEIGHT_M = 2.0;   // ... and the phone's height over it is one that a hand can hold

/** The floor's height in the tracking frame, from the readings that look down, and how sure it is. The AR session says that its floor is at
 *  height 0 (local-floor), but the session's own estimate can be off by a hand's width, which lifts or sinks the house. A reading that
 *  looks down by more than about 10 degrees, within range, gives a point at a height, and a look whose points lie level gives the height
 *  of a level surface. The floor is the lowest cluster of those heights that many looks agree on, as the lowest flat surface: a table
 *  top or a bed is higher. The agreement of looks is the confidence that the session itself does not give. startY: the camera's height
 *  at the scan's first place. Returns {y, height, looks, spread, extent, confident}; y is null where no look read a level surface. */
export function floorEstimate(samples, startY) {
  // The downward readings of each look, as sums: a look is the samples of one time `t`.
  const perLook = new Map();
  let down = 0;
  samples.forEach((sm, i) => {
    if (!(sm.dir[1] < -0.17)) return;
    down += 1;
    const len = sm.depth / sm.scale, off = sm.off || [0, 0, 0], key = sm.t ?? `s${i}`;
    const x = off[0] + sm.dir[0] * len, y = startY + off[1] + sm.dir[1] * len, z = off[2] + sm.dir[2] * len;
    let a = perLook.get(key);
    if (!a) perLook.set(key, (a = { n: 0, x: 0, y: 0, z: 0, xx: 0, yy: 0, zz: 0, ox: off[0], oz: off[2], lo: Infinity, hi: -Infinity }));
    a.n += 1; a.x += x; a.y += y; a.z += z; a.xx += x * x; a.yy += y * y; a.zz += z * z;
    const tilt = Math.asin(Math.max(-1, sm.dir[1]));
    if (tilt < a.lo) a.lo = tilt;
    if (tilt > a.hi) a.hi = tilt;
  });
  if (!down) return { y: null, height: null, looks: 0, spread: null, extent: 0, confident: false };
  // A look reads a level surface where its points lie at one height and spread on the plan (FLOOR_LOOK_*). The points of a wall spread in
  // height and lie on one line of the plan, so a wall that the phone reads at one tilt as it turns is no floor, however often its
  // heights repeat.
  const bins = new Map();
  for (const a of perLook.values()) {
    if (a.n < FLOOR_LOOK_POINTS || a.hi - a.lo < FLOOR_LOOK_ANGLE_RAD) continue;
    const mx = a.x / a.n, my = a.y / a.n, mz = a.z / a.n;
    const sy = Math.sqrt(Math.max(0, a.yy / a.n - my * my)), sh = Math.sqrt(Math.max(0, a.xx / a.n - mx * mx) + Math.max(0, a.zz / a.n - mz * mz));
    if (sy > FLOOR_LOOK_SPREAD_M || sh < FLOOR_LOOK_REACH_M || sy > FLOOR_LOOK_FLAT * sh) continue;
    const k = Math.round(my / FLOOR_BIN_M);
    let b = bins.get(k);
    if (!b) bins.set(k, (b = []));
    b.push({ y: my, azimuth: Math.atan2(mx - a.ox, -(mz - a.oz)), ox: a.ox, oz: a.oz });
  }
  if (!bins.size) return { y: null, height: null, looks: 0, spread: null, extent: 0, confident: false };
  const group = (k) => [...(bins.get(k - 1) || []), ...(bins.get(k) || []), ...(bins.get(k + 1) || [])];
  const looksOf = (k) => group(k).length;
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

// ── the scan's voxel map: built look by look, so that nothing is worked out in one piece at the end ──
// A voxel is a cube of VOXEL_M in the tracking frame, less the scan's first place. Each look adds its readings in three dimensions: the
// voxel where a ray ends counts the look as one that read it, and each voxel that the ray crosses on its way counts the look as one that
// saw through it. A voxel stands where enough looks read it and not many more saw through it, so the rays cut the empty space away and
// the surfaces stay: the floor, the walls, the ceiling and the furniture alike. The voxels that stand are what the screen shows, and
// those at a wall's height are the wall hits that the fit uses. All of it comes from counters that each look updates, so a fit has no
// preparing to do.
export const VOXEL_M = 0.12;
export const WALL_Y_MIN = 0.5, WALL_Y_MAX = 2.0;   // a voxel is a wall's where its height in the tracking frame lies in this range: the session's floor is at 0, and the found floor is within a hand's width of it ...
export const LEVEL_SLOPE = 0.35;                    // ... and a ray with a slope under this read it: a ray that looks down steeply reads a table top or a bed, which is no wall
export const VOXEL_SURE_LOOKS = 4;                  // the screen shows a voxel only when this many looks read it
export const LOOK_GAP_S = 0.05;                     // a voxel counts a look only when this long passed since the look that it counted last: a look that comes sooner adds its readings and no count, so that a count of looks means the same at each scan frequency
// Whether a voxel counts the look at time t, after the look that it counted last.
const lookDue = (last, t) => last === null || Math.abs(t - last) >= LOOK_GAP_S;

/** A new map: `vox` holds each voxel that a ray ended in or crossed, by its key, and `read` lists the voxels that a ray ended in, as
 *  [key, voxel], so that the hits and the voxels to draw are made from those alone. */
export function newVoxelMap() { return { vox: new Map(), read: [], looks: 0, startY: 0 }; }

// A voxel's key is its three indexes in one number, 10 bits each: the map reaches 61 m each way from the scan's first place.
const voxelKey = (ix, iy, iz) => ((ix + 512) & 1023) | (((iy + 512) & 1023) << 10) | (((iz + 512) & 1023) << 20);
const voxelIndex = (v) => Math.floor(v / VOXEL_M);
// cx0..cz1 is the box on the plan of the camera places that read the voxel: a voxel that the phone read from places far apart is
// confirmed from two views, and one that it read from one place has only that view's depth behind it.
// fx, fz and fn give the mean place on the plan of the rays that crossed the voxel, one place for each look, for the free space (voxelFree).
const newVoxel = () => ({ hit: 0, lastHit: null, thru: 0, lastThru: null, wall: 0, lastWall: null, n: 0, x: 0, y: 0, z: 0, ox: 0, oz: 0, cx0: Infinity, cx1: -Infinity, cz0: Infinity, cz1: -Infinity, fx: 0, fz: 0, fn: 0 });

/** Adds the samples of one look (each {dir, scale, depth, off}; t: the look's time in seconds; startY: the camera's height in the tracking
 *  frame at the scan's first place). Each ray is walked in steps of half a voxel from the camera to CARVE_END_M short of its end: the
 *  last stretch does not carve, since the reading's own error is of that size. Each reading adds to its voxel's mean place. A voxel's
 *  counts of looks rise at most once in LOOK_GAP_S, however many rays a look has and however often the looks come. */
export function voxelsAdd(m, samples, t, startY) {
  m.looks += 1;
  m.startY = startY;
  const step = VOXEL_M / 2;
  for (const sm of samples) {
    const len = sm.depth / sm.scale, off = sm.off || [0, 0, 0], d = sm.dir;
    const hx = off[0] + d[0] * len, hy = off[1] + d[1] * len, hz = off[2] + d[2] * len;
    const hk = voxelKey(voxelIndex(hx), voxelIndex(hy), voxelIndex(hz));
    let v = m.vox.get(hk);
    if (!v) m.vox.set(hk, (v = newVoxel()));
    if (!v.n) m.read.push([hk, v]);
    v.n += 1; v.x += hx; v.y += hy; v.z += hz; v.ox += off[0]; v.oz += off[2];
    if (off[0] < v.cx0) v.cx0 = off[0];
    if (off[0] > v.cx1) v.cx1 = off[0];
    if (off[2] < v.cz0) v.cz0 = off[2];
    if (off[2] > v.cz1) v.cz1 = off[2];
    if (lookDue(v.lastHit, t)) { v.hit += 1; v.lastHit = t; }
    if (Math.abs(d[1]) <= LEVEL_SLOPE && lookDue(v.lastWall, t)) { v.wall += 1; v.lastWall = t; }
    const steps = Math.floor((len - CARVE_END_M) / step);
    let prev = -1;
    for (let s = 1; s <= steps; s++) {
      const r = s * step, rx = off[0] + d[0] * r, rz = off[2] + d[2] * r, k = voxelKey(voxelIndex(rx), voxelIndex(off[1] + d[1] * r), voxelIndex(rz));
      if (k === prev || k === hk) continue;
      prev = k;
      let c = m.vox.get(k);
      if (!c) m.vox.set(k, (c = newVoxel()));
      if (lookDue(c.lastThru, t)) { c.thru += 1; c.lastThru = t; c.fx += rx; c.fz += rz; c.fn += 1; }
    }
  }
}

/** Whether a voxel stands: at least CONSENSUS_MIN looks read it, and the looks that saw through it are under CARVE_MIN, or no more than
 *  CARVE_RATIO times the looks that read it. */
export const voxelStands = (v) => v.hit >= CONSENSUS_MIN && !(v.thru >= CARVE_MIN && v.thru > CARVE_RATIO * v.hit);

/** How far apart the camera places that read a voxel lie on the plan, in metres: the diagonal of their box, and 0 for a voxel that no
 *  ray ended in. The depth comes from the camera's motion, so a voxel that the phone read from places far apart is the surer one. */
export const voxelBaseline = (v) => (v.n ? Math.hypot(v.cx1 - v.cx0, v.cz1 - v.cz0) : 0);

/** The wall voxels that stand, one by one, for a check of the model against the scan: each is [x, z, ox, oz, y, baseline, t], the mean
 *  place of the voxel's readings on the plan, the mean camera place that read it, its mean height in the tracking frame, how far apart
 *  its camera places lie (voxelBaseline) and the time of its last look. Places are less the scan's first place. Only a voxel at a
 *  wall's height that a level ray read counts, as in voxelHits, and only one whose baseline is at least `minBaseline`. `floorY` is
 *  the floor's height in the tracking frame, as in voxelHits. */
export function voxelWallPoints(m, minBaseline = 0, floorY = 0) {
  const out = [];
  for (const [, v] of m.read) {
    if (!v.wall || !voxelStands(v)) continue;
    const y = m.startY + v.y / v.n, base = voxelBaseline(v);
    if (y - floorY < WALL_Y_MIN || y - floorY > WALL_Y_MAX || base < minBaseline) continue;
    out.push([v.x / v.n, v.z / v.n, v.ox / v.n, v.oz / v.n, y, base, v.lastHit]);
  }
  return out;
}

/** The wall hits of the map, in the form that hitsCost takes: [x, z, ux, uz, ox, oz, t]. A wall voxel is one at a wall's height that a
 *  level ray read. The hits are one for each column of the plan that holds a wall voxel that stands, at the mean place of those voxels'
 *  readings, so that a wall read at many heights counts once. With fewer than 8 such columns, every column that holds a wall voxel is a hit.
 *  `floorY` is the floor's height in the tracking frame: the wall band, WALL_Y_MIN to WALL_Y_MAX, counts from it. The session's own
 *  floor is at 0 and can lie a hand's width or more off the floor that the scan found. With a band that counts from a floor that is too
 *  high, the band's top reaches the ceiling, and a reading of the ceiling becomes a wall hit. */
export function voxelHits(m, floorY = 0) {
  const sure = new Map(), any = new Map();
  const add = (map, k, v) => {
    let c = map.get(k);
    if (!c) map.set(k, (c = { px: 0, pz: 0, ox: 0, oz: 0, n: 0, t: v.lastHit }));
    c.px += v.x / v.n; c.pz += v.z / v.n; c.ox += v.ox / v.n; c.oz += v.oz / v.n; c.n += 1;
  };
  for (const [k, v] of m.read) {
    if (!v.wall) continue;
    const y = m.startY + v.y / v.n - floorY;
    if (y < WALL_Y_MIN || y > WALL_Y_MAX) continue;
    // The column's key is the voxel's key less its height index.
    const col = k & ~(1023 << 10);
    add(any, col, v);
    if (voxelStands(v)) add(sure, col, v);
  }
  const use = sure.size >= 8 ? sure : any;
  return [...use.values()].map((c) => {
    const px = c.px / c.n, pz = c.pz / c.n, ox = c.ox / c.n, oz = c.oz / c.n, len = Math.hypot(px - ox, pz - oz) || 1;
    return [px, pz, (px - ox) / len, (pz - oz) / len, ox, oz, c.t];
  });
}

export const FREE_Y_MIN = 1.0, FREE_Y_MAX = 2.0;   // the free space counts in this band of height over the floor: over a couch and a table, and under the ceiling
export const FREE_MIN_LOOKS = 3;                    // a voxel is free where the rays of at least this many looks crossed it and no ray ended in it ...
export const FREE_MIN_VOXELS = 2;                   // ... and a column of the plan is free where at least this many of its voxels in the band are free, and none holds a reading

/** The free space that the scan saw through, as places on the plan: [x, z] for each free column, less the scan's first place, at the
 *  mean place of the rays that crossed it. The rays fill the room like a balloon: every place that a ray crossed is empty, so the house
 *  must lie where none of its walls stands in that space. hitsCost prices each free place that lies on a wall. `floorY` is the
 *  floor's height in the tracking frame. */
export function voxelFree(m, floorY = 0) {
  const cols = new Map();
  for (const [k, v] of m.vox) {
    const y = m.startY + ((((k >> 10) & 1023) - 512) + 0.5) * VOXEL_M - floorY;
    if (y < FREE_Y_MIN || y > FREE_Y_MAX) continue;
    const col = k & ~(1023 << 10);
    let c = cols.get(col);
    if (!c) cols.set(col, (c = { x: 0, z: 0, n: 0, free: 0, read: false }));
    if (v.hit > 0) { c.read = true; continue; }
    if (v.thru < FREE_MIN_LOOKS || !v.fn) continue;
    c.x += v.fx / v.fn; c.z += v.fz / v.fn; c.n += 1; c.free += 1;
  }
  const out = [];
  for (const c of cols.values()) if (!c.read && c.free >= FREE_MIN_VOXELS) out.push([c.x / c.n, c.z / c.n]);
  return out;
}

/** The voxels to draw, as x, y, z in the tracking frame (the scan's first place added), each the voxel's middle, so that they lie on one
 *  grid like blocks. Only a confident voxel is drawn: one that stands, and that VOXEL_SURE_LOOKS or more looks read. A voxel that no look
 *  read, one that few looks read and one that the rays cut away are not drawn, so the camera's picture shows everywhere else. At most
 *  `max` voxels, the newest. start: [x, y, z] of the scan's first place. */
export function voxelPoints(m, start, max = 4000) {
  const out = [];
  for (const [k, v] of m.read) {
    if (v.hit < VOXEL_SURE_LOOKS || !voxelStands(v)) continue;
    const ix = (k & 1023) - 512, iy = ((k >> 10) & 1023) - 512, iz = ((k >> 20) & 1023) - 512;
    out.push(start[0] + (ix + 0.5) * VOXEL_M, start[1] + (iy + 0.5) * VOXEL_M, start[2] + (iz + 0.5) * VOXEL_M);
  }
  return Float32Array.from(out.length > max * 3 ? out.slice(-max * 3) : out);
}

/** At most `max` of the hits ([x, z, ...]), as a pick that depends on each hit's place alone: a hit stays where a number made from its
 *  voxel column on the plan has its lowest bits at 0, with as few bits as bring the count to `max` or under. So the same columns stay
 *  from one fit to the next as the scan grows, where an even pick of a growing list takes other hits each time and moves the fit. The
 *  pick is a regular pattern on the plan, so the hits stay spread over what the scan read. */
export function stablePick(hits, max) {
  if (hits.length <= max) return hits;
  const marks = hits.map((p) => (Math.imul(Math.floor(p[0] / VOXEL_M), 73856093) ^ Math.imul(Math.floor(p[1] / VOXEL_M), 19349663)) >>> 0);
  for (let bits = 1; bits <= 16; bits++) {
    const mask = (1 << bits) - 1, out = hits.filter((_, i) => (marks[i] & mask) === 0);
    if (out.length <= max) return out;
  }
  return hits.slice(0, max);
}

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
export const ROBUST_SIGMA_M = 0.15;      // the robust cost counts a point as on the wall within about this distance, and the same beyond it
export const ROBUST_SHORT = 0.15;        // the most that a point short of its wall costs in the robust cost (furniture is common) ...
export const ROBUST_BEYOND = 0.5;        // ... and the most that a point past its wall costs
export const FREE_CLEAR_M = 0.05;        // a free place within this of a wall of the model has that wall in space that the phone saw through ...
export const FREE_WEIGHT = 2;            // ... and the share of the free places that are blocked so costs this times itself: 1% blocked costs 0.02, which is more than a turn of 4 degrees gained on the hits of a scan of a house
export function hitsCost(df, hits, x, y, turn, map = null, robust = false, free = null) {
  const c = Math.cos(turn), s = Math.sin(turn), step = df.cell;
  let cost = 0, inliers = 0, hidden = 0, blocked = 0;
  // The free space (voxelFree): each free place that lies on a wall of the model counts as blocked. The scanned space is one shape that
  // must lie inside the model's rooms, and a turn that is a few degrees off puts a long stretch of it across a wall.
  if (free) for (const [fx, fz] of free) if (distanceAt(df, x + c * fx - s * fz, y + s * fx + c * fz) < FREE_CLEAR_M) blocked += 1;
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
    if (d === Infinity) { cost += robust ? ROBUST_BEYOND : BEYOND_WEIGHT * HUBER_M * HUBER_M; continue; }
    // The distance grows away from the wall, so the wall lies the other way along the grid's slope. Where the grid is flat (the cap),
    // no wall is near, and the point counts as short.
    const gx = distanceAt(df, px + step, py) - distanceAt(df, px - step, py), gy = distanceAt(df, px, py + step) - distanceAt(df, px, py - step);
    const ux2 = c * ux - s * uz, uy2 = s * ux + c * uz, ahead = !Number.isFinite(gx + gy) || (gx === 0 && gy === 0) || -(gx * ux2 + gy * uy2) > 0;
    if (robust) {
      // The cost of a point saturates: a point far from every wall (a chair, a window, a stray reading) costs its largest price whether it
      // is 0.5 m or 1 m off, so the many outliers add no slope, and the points on the walls give the pose its sharp minimum.
      const off = ahead ? d : Math.max(d - BEYOND_SLACK_M, 0), k = 1 - Math.exp(-((off / ROBUST_SIGMA_M) ** 2));
      cost += (ahead ? ROBUST_SHORT : ROBUST_BEYOND) * k;
    } else if (ahead) cost += SHORT_WEIGHT * d * d;
    else { const over = Math.min(Math.max(d - BEYOND_SLACK_M, 0), HUBER_M); cost += BEYOND_WEIGHT * over * over; }
  }
  return { cost: cost / hits.length + (VISIBILITY_PENALTY * hidden) / hits.length + (free && free.length ? (FREE_WEIGHT * blocked) / free.length : 0), inliers, hidden, blocked };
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
  // The hits that agree, and at most maxHits of them (default 400), spread over the scan: the work grows with their number. With
  // `opts.hits` (the voxel map's cells, voxelHits) there is nothing to prepare.
  let all = opts.hits || wallHits(samples || [], camH, ceilH);
  if (all.length < 8) return null;
  const hits = opts.hits ? stablePick(all, opts.maxHits || 400) : evenPick(opts.consensus ? consensusHits(all) : all, opts.maxHits || 400);
  const df = opts.df || distanceGrid(segs, 0.05, 1.0), index = opts.index || buildIndex(segs);
  // The free space that the scan saw through (voxelFree), as at most maxFree places (default 600) by the same stable pick. The coarse
  // search over every place and turn takes a quarter of them, so that it stays fast, and the refinement takes them all.
  const free = opts.free && opts.free.length ? stablePick(opts.free, opts.maxFree || 600) : null;
  const coarseFree = free ? stablePick(free, Math.max(40, Math.ceil((opts.maxFree || 600) / 4))) : null;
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
        const turn = (i * TAU) / turns, r = hitsCost(df, hits, x, y, turn, map, !!opts.robust, coarseFree);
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
          const r = hitsCost(df, hits, x, y, turn, mapAt(x, y), !!opts.robust, free), s = score(r.cost, x, y);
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
  return { x: best.x, y: best.y, turn: ((best.turn % TAU) + TAU) % TAU, cost: best.cost, inliers: best.inliers, n: hits.length, gap, hidden: best.hidden, blocked: best.blocked, free: free ? free.length : 0 };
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
  return coverageOf(coverageAdd(new Array(Math.round(360 / binDeg)).fill(0), samples), minPerBin);
}
/** Adds the samples to the bins of the way round (an array of counts, one for each equal part of the turn), and returns the bins. A scan
 *  keeps its bins and adds each look to them, so that no look counts the whole scan again. */
export function coverageAdd(count, samples) {
  const n = count.length, binDeg = 360 / n;
  for (const s of samples) {
    const h = Math.hypot(s.dir[0], s.dir[2]);
    if (h < 0.3) continue;
    count[Math.floor(((((Math.atan2(s.dir[0], -s.dir[2]) * 180) / Math.PI) % 360) + 360) % 360 / binDeg) % n] += 1;
  }
  return count;
}
/** The share of the bins that hold at least `minPerBin` samples. */
export const coverageOf = (count, minPerBin = 3) => count.filter((c) => c >= minPerBin).length / count.length;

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
