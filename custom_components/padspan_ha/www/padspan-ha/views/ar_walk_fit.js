// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The phone's place from what its depth sensor sees (T0389 A318): the distances to the walls round the phone, at a number of
// directions, against the walls of the 3D house, give the place on the plan and the way the phone faces. It is a scan match, as a
// lidar robot does it. The phone's own tracking gives which way is up (local-floor), so the height is known and the unknowns are
// the place (x, y) and the turn between the camera's frame and the house's. No DOM and no three.js here: node tests it on a house
// of known walls and distances that a script makes.
//
// The depth that WebXR gives is the distance from the camera plane, not the length of the ray (WebXR Depth Sensing Module,
// section 4 "Interpreting the results"; mirror in docs/webxr-depth-sensing). A sample therefore keeps the factor between them.

const TAU = Math.PI * 2;
const NEIGHBOURS = [-1, 0, 1].flatMap((a) => [-1, 0, 1].flatMap((b) => [-1, 0, 1].map((c) => [a, b, c]))).filter(([a, b, c]) => a || b || c);
export const RAYS = 120;                 // the azimuths of a range map, 3 degrees apart
export const MAX_DEPTH_M = 7;            // a depth over this is not used: the sensor is poor there
export const MIN_DEPTH_M = 0.3;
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

/** The distance from (x, y) along each of RAYS azimuths (azimuth k is atan2(dy, dx) = k * TAU / RAYS) to the nearest segment, or
 *  Infinity. */
export function rangeMap(segs, x, y, rays = RAYS) {
  const out = new Float32Array(rays).fill(Infinity);
  for (let k = 0; k < rays; k++) {
    const a = (k * TAU) / rays, dx = Math.cos(a), dy = Math.sin(a);
    let best = Infinity;
    for (let s = 0; s + 3 < segs.length; s += 4) {
      const ex = segs[s + 2] - segs[s], ey = segs[s + 3] - segs[s + 1];
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const qx = segs[s] - x, qy = segs[s + 1] - y;
      const t = (qx * ey - qy * ex) / den, u = (qx * dy - qy * dx) / den;
      if (t > 1e-4 && u >= 0 && u <= 1 && t < best) best = t;
    }
    out[k] = best;
  }
  return out;
}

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

/** rangeMap on an index: the same distances, found by walking the ray from cell to cell until a wall is nearer than the next cell. */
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

const rangeAt = (map, az) => {
  const f = (((az % TAU) + TAU) % TAU) / TAU * map.length, k = Math.floor(f), w = f - k, a = map[k % map.length], b = map[(k + 1) % map.length];
  return Number.isFinite(a) && Number.isFinite(b) ? a * (1 - w) + b * w : Math.min(a, b);
};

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

/** How well a pose explains the samples, lower is better: at the place (x, y) with the camera's frame turned by `turn` radians
 *  onto the plan, the camera `camH` above the floor and the ceiling `ceilH` over it. map is the range map of the place. Each
 *  sample's depth is set against the distance to the nearest wall, the floor or the ceiling, with the residual capped at HUBER_M. */
export function poseCost(map, samples, turn, camH, ceilH) {
  const c = Math.cos(turn), s = Math.sin(turn);
  let cost = 0, inliers = 0;
  for (const sm of samples) {
    const dx = sm.dir[0], dz = sm.dir[2], dyUp = sm.dir[1], h = Math.hypot(dx, dz);
    const px = c * dx - s * dz, py = s * dx + c * dz;
    // A sample that was read where the phone stood off the scan's first place (a person who turns holds the phone out in front, so it
    // circles) has `off` [x, y, z], its place less the first place, in the camera's frame. To first order, the range along the ray is
    // the range from the first place less the offset along the ray, and the floor and the ceiling are the offset's height nearer or farther.
    const off = sm.off, along = off ? (c * off[0] - s * off[2]) * px + (s * off[0] + c * off[2]) * py : 0, oy = off ? off[1] : 0;
    let t = h > 1e-3 ? (rangeAt(map, Math.atan2(py, px)) - along / (h || 1)) / h : Infinity;
    if (dyUp < -1e-3) t = Math.min(t, (camH + oy) / -dyUp);
    else if (dyUp > 1e-3) t = Math.min(t, (ceilH - camH - oy) / dyUp);
    const r = Math.abs(sm.depth - t * sm.scale);
    if (!(r < Infinity)) { cost += HUBER_M * HUBER_M; continue; }
    if (r < 0.15) inliers += 1;
    cost += Math.min(r, HUBER_M) ** 2;
  }
  return { cost: cost / samples.length, inliers };
}

/** The place and the turn that fit best. opts: {center: [x, y] the guess, radius (m), coarse (m), camH, ceilH, k (candidates refined), prior (cost for each m squared from the guess)}.
 *  Returns {x, y, turn (rad), cost, inliers, n, gap} or null with fewer than 8 samples. gap is the best other fit's cost less the
 *  best's, for a place at least 1 m from it: where it is small, two places explain the walls alike (a room with a twin), and the
 *  answer should not be trusted. `segs` are the house's walls at the camera's height (wallSegments). */
export function* fitPoseSteps(segs, samples, opts) {
  if (!samples || samples.length < 8) return null;
  const { center, radius = 7, coarse = 0.5, camH = 1.4, ceilH = 2.45, k = 6, prior = PRIOR_PER_M2 } = opts;
  const index = opts.index || buildIndex(segs);
  // The score is the cost, and a small price for the distance from the guess: where two places explain the walls alike, the one
  // nearer the guess is the more likely, and the fit never refuses a place for want of a good enough match.
  const score = (cost, x, y) => cost + prior * ((x - center[0]) ** 2 + (y - center[1]) ** 2);
  const cands = [];
  const turns = 60;
  for (let x = center[0] - radius; x <= center[0] + radius + 1e-9; x += coarse) {
    for (let y = center[1] - radius; y <= center[1] + radius + 1e-9; y += coarse) {
      const map = rangeMapIndexed(index, x, y);
      if (Math.min(...map) < 0.2) continue;                  // inside a wall
      let best = null;
      for (let i = 0; i < turns; i++) {
        const turn = (i * TAU) / turns, r = poseCost(map, samples, turn, camH, ceilH);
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
          const x = cur.x + ix * stepM, y = cur.y + iy * stepM, turn = cur.turn + it * stepT, map = rangeMapIndexed(index, x, y);
          if (Math.min(...map) < 0.2) continue;
          const r = poseCost(map, samples, turn, camH, ceilH), s = score(r.cost, x, y);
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
  return { x: best.x, y: best.y, turn: ((best.turn % TAU) + TAU) % TAU, cost: best.cost, inliers: best.inliers, n: samples.length, gap };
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

/** The marker (the place and the heading in degrees on the plan, 0 is +x and 90 is down the plan) that a fit gives, for a camera
 *  that looks along fwd = [x, z] in its frame now. */
export function markerFromFit(fit, fwd) {
  const n = Math.hypot(fwd[0], fwd[1]) || 1, c = Math.cos(fit.turn), s = Math.sin(fit.turn);
  const px = (c * fwd[0] - s * fwd[1]) / n, py = (s * fwd[0] + c * fwd[1]) / n;
  return { x: fit.x, y: fit.y, deg: (((Math.atan2(py, px) * 180) / Math.PI) % 360 + 360) % 360 };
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
