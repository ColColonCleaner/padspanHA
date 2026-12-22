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
    const a = ((2 * u - 1) - P[8]) / P[0], b = ((1 - 2 * v) - P[9]) / P[5], n = Math.hypot(a, b, 1);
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
    let t = h > 1e-3 ? rangeAt(map, Math.atan2(py, px)) / h : Infinity;
    if (dyUp < -1e-3) t = Math.min(t, camH / -dyUp);
    else if (dyUp > 1e-3) t = Math.min(t, (ceilH - camH) / dyUp);
    const r = Math.abs(sm.depth - t * sm.scale);
    if (!(r < Infinity)) { cost += HUBER_M * HUBER_M; continue; }
    if (r < 0.15) inliers += 1;
    cost += Math.min(r, HUBER_M) ** 2;
  }
  return { cost: cost / samples.length, inliers };
}

/** The place and the turn that fit best. opts: {center: [x, y] the guess, radius (m), coarse (m), floorY, ceilH, k (candidates refined)}.
 *  Returns {x, y, turn (rad), cost, inliers, n, gap} or null with fewer than 8 samples. gap is the best other fit's cost less the
 *  best's, for a place at least 1 m from it: where it is small, two places explain the walls alike (a room with a twin), and the
 *  answer should not be trusted. `segs` are the house's walls at the camera's height (wallSegments). */
export function fitPose(segs, samples, opts) {
  if (!samples || samples.length < 8) return null;
  const { center, radius = 5, coarse = 0.4, camH = 1.4, ceilH = 2.45, k = 6 } = opts;
  const index = opts.index || buildIndex(segs);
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
      cands.push(best);
    }
  }
  if (!cands.length) return null;
  cands.sort((a, b) => a.cost - b.cost);
  // The best few places that are not the same place: the next best candidate beside a good one is only that one's neighbour.
  const picked = [];
  for (const c of cands) {
    if (picked.every((o) => Math.hypot(c.x - o.x, c.y - o.y) >= 0.8)) picked.push(c);
    if (picked.length >= k) break;
  }
  // Refine each: a finer place and a finer turn, kept only where they lower the cost.
  const refined = [];
  for (const c0 of picked) {
    let cur = c0, stepM = coarse / 2, stepT = TAU / turns / 2;
    for (let round = 0; round < 4; round++) {
      let improved = true;
      while (improved) {
        improved = false;
        // The 26 neighbours of the pose in place, place and turn, so that a narrow valley that runs across the axes is followed.
        for (const [ix, iy, it] of NEIGHBOURS) {
          const x = cur.x + ix * stepM, y = cur.y + iy * stepM, turn = cur.turn + it * stepT, map = rangeMapIndexed(index, x, y);
          if (Math.min(...map) < 0.2) continue;
          const r = poseCost(map, samples, turn, camH, ceilH);
          if (r.cost < cur.cost - 1e-9) { cur = { x, y, turn, ...r }; improved = true; }
        }
      }
      stepM /= 2; stepT /= 2;
    }
    refined.push(cur);
  }
  refined.sort((a, b) => a.cost - b.cost);
  const best = refined[0];
  const other = refined.find((c) => Math.hypot(c.x - best.x, c.y - best.y) >= 1.0);
  return { x: best.x, y: best.y, turn: ((best.turn % TAU) + TAU) % TAU, cost: best.cost, inliers: best.inliers, n: samples.length, gap: other ? other.cost - best.cost : Infinity };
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
