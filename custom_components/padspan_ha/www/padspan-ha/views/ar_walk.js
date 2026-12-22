// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The AR walk page (T0389 A317): the house drawn over the phone's camera in an immersive-ar session, so the person sees how
// well the camera's tracking and the house's alignment fit the real walls. The AR session shows only its DOM overlay root,
// so every control of the walk sits in that one element: the plan that takes the two pins, the nudge buttons, the read-out,
// and the exit.
//
// Two parts. The first part has no DOM and no three.js, so node tests it: the state of the walk (the floor, the pins, the
// nudge, the pose), the plan's view, and the faces to draw. The second part builds the overlay and runs the session.
// ar_walk_geometry.js holds the arithmetic of the alignment, and walk_track.py the same arithmetic on the server.
const _fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v && Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m));
const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`).catch(() => ({ t: _fill }));
const G = await import(`./ar_walk_geometry.js${new URL(import.meta.url).search}`);
const R = await import(`./ar_walk_record.js${new URL(import.meta.url).search}`);
const FIT = await import(`./ar_walk_fit.js${new URL(import.meta.url).search}`);

// ── the scan: the phone finds its own place from the walls that its depth sensor sees ──
// Each look reads the whole depth map inside a cone of 20 degrees round the camera's centre, and keeps and shows only the furthest reading at the height of a wall (FIT.furthestInCone), because a chair or a person is nearer than the wall behind it. The depth map's own resolution is the limit, not a count of rays.
export const SCAN_EVERY_MS = 66;
export const SCAN_DONE_COVER = 0.95;    // the scan ends by itself when this much of the way round is covered (23 of 24 bins, which a full turn of the person gives) ...
export const SCAN_NARROW_COVER = 0.5;  // a scan that saw less than this of the way round gives a turn that the walls in view do not decide
export const SCAN_MIN_SAMPLES = 90;   // ... with at least this many samples
export const SCAN_MAX_MS = 30000;       // and it gives up after this long
export const SCAN_MAX_SAMPLES = 3000;
export const SCAN_MOVED_M = 0.7;        // the phone moved this far from where the scan began: the place is less sure

/** What the overlay shows of a scan: {state: idle | scanning | fitting | done | failed, n, cover, verdict, moved}. */
export const idleScan = () => ({ state: "idle", n: 0, cover: 0, verdict: "", moved: false });

/** Add what the depth sensor gave in one look: view {projectionMatrix, orientation}, points [{u, v, depth}], the camera's place
 *  [x, y, z] now. Returns the next scan: it ends (state "fitting") with enough of the way round, or with enough time. */
export function scanAdd(scan, view, points, at, nowMs) {
  const start = scan.start || at;
  // Each sample keeps where the phone stood when it was read, less the scan's first place: the phone circles while the person turns.
  const off = [at[0] - start[0], at[1] - start[1], at[2] - start[2]];
  // A look gives the point that FIT.furthestInCone kept (none where no reading is at the height of a wall).
  const fresh = FIT.samplesFrom(view, points).map((s) => ({ ...s, off }));
  const samples = scan.samples.concat(fresh).slice(-SCAN_MAX_SAMPLES);
  const moved = scan.moved || Math.hypot(at[0] - start[0], at[2] - start[2]) > SCAN_MOVED_M;
  const cover = FIT.coverage(samples), began = scan.began ?? nowMs;
  const done = (cover >= SCAN_DONE_COVER && samples.length >= SCAN_MIN_SAMPLES) || nowMs - began > SCAN_MAX_MS;
  // What the kept ray hit, as a point in the camera's frame: this look's (the one ray that is drawn) and all the looks' (the cloud).
  const hits = FIT.cloudOf(fresh, at), kept = hits, old = scan.cloud || new Float32Array(0);
  const cloud = new Float32Array(Math.min(old.length + kept.length, SCAN_MAX_SAMPLES * 3));
  cloud.set(old.length + kept.length > cloud.length ? old.subarray(old.length + kept.length - cloud.length) : old);
  cloud.set(kept.subarray(0, Math.min(kept.length, cloud.length)), Math.max(0, cloud.length - kept.length));
  return { ...scan, samples, start, moved, cover, began, n: samples.length, state: done ? "fitting" : "scanning", hits, cloud };
}

/** What the camera draws while a scan runs: {points: the cloud, rays: a line from the camera to each point of the last look}. Both in
 *  the camera's frame. The rays start a little under the camera, so that a ray along the view shows. */
export function scanOverlay(scan, at) {
  const hits = scan.hits || new Float32Array(0), rays = new Float32Array((hits.length / 3) * 6);
  for (let i = 0; i < hits.length / 3; i++) {
    rays.set([at[0], at[1] - 0.12, at[2], hits[3 * i], hits[3 * i + 1], hits[3 * i + 2]], 6 * i);
  }
  return { points: scan.cloud || new Float32Array(0), rays };
}

/** How far the camera looks up (positive) or down (negative), in degrees, from its view direction; null without one. */
export function pitchDeg(dir) { return dir ? (Math.asin(Math.max(-1, Math.min(1, dir[1]))) * 180) / Math.PI : null; }
export const LEVEL_DEG = 12;        // the phone is level when it looks up or down by less than this

export const FIT_MAX_SAMPLES = 240;     // the fit uses at most this many samples, spread over the scan: more only slow it

/** The samples that the fit uses: all of them up to FIT_MAX_SAMPLES, and above that an even pick of them. */
export function thinSamples(samples, max = FIT_MAX_SAMPLES) {
  if (samples.length <= max) return samples;
  const out = [];
  for (let i = 0; i < max; i++) out.push(samples[Math.floor((i * samples.length) / max)]);
  return out;
}

export const ESTIMATE_PRIOR_PER_M2 = 0.0002;   // PadSpan's own estimate of the phone is only a weak price for distance: its error is metres, and a fit that is better by more than this price at 5 m wins

/** The fit of a finished scan for the walk w, or null: the place and the turn at which the depth points lie on the house's walls, on
 *  the floor where they lie best. The person places nothing. Each floor of the house is tried, at the camera's height over its base, and
 *  the whole floor is searched, unless `radius` limits it to the square round PadSpan's estimate of the phone (w.estimate). Where the
 *  depth readings are too few, the session's detected planes are used on the walk's floor. It is written as steps with pause points: a
 *  driver that waits at them keeps the page's frames running during the math. */
export function* scanFitSteps(w, scan, radius = null, planes = null) {
  if (!w.house || !w.house.pos) return null;
  const camH = w.floorKnown && scan.start ? scan.start[1] : PHONE_FALLBACK_M;
  const floors = w.floors && w.floors.length ? w.floors : [{ id: w.floorId, base: typeof w.elev[w.floorId] === "number" ? w.elev[w.floorId] : 0 }];
  const samples = thinSamples(scan.samples);
  let best = null;
  for (const f of floors) {
    const segs = FIT.wallSegments(w.house.pos, (typeof f.base === "number" ? f.base : 0) + camH);
    if (!segs.length) continue;
    const box = FIT.boxOf(segs), est = w.estimate && w.estimate.floorId === f.id ? [w.estimate.x, w.estimate.y] : null;
    const area = est && radius ? [Math.max(box[0], est[0] - radius), Math.max(box[1], est[1] - radius), Math.min(box[2], est[0] + radius), Math.min(box[3], est[1] + radius)] : box;
    const byDepth = yield* FIT.fitPoseSteps(segs, samples, { center: est || [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], box: area, prior: est ? ESTIMATE_PRIOR_PER_M2 : 0, coarse: 0.5, camH, ceilH: BAND_ABOVE_M });
    if (byDepth && (!best || byDepth.cost < best.cost)) best = { ...byDepth, method: "depth", floorId: f.id };
  }
  if (best) return best;
  // Too few depth readings: the session's detected planes are the walls, on the walk's floor.
  if (planes && planes.length && scan.start) {
    const zBase = typeof w.elev[w.floorId] === "number" ? w.elev[w.floorId] : 0, segs = FIT.wallSegments(w.house.pos, zBase + camH);
    if (!segs.length) return null;
    const box = FIT.boxOf(segs), rel = planes.map((p) => ({ ...p, a: [p.a[0] - scan.start[0], p.a[1] - scan.start[2]], b: [p.b[0] - scan.start[0], p.b[1] - scan.start[2]] }));
    const byPlanes = yield* FIT.fitPlanesSteps(segs, rel, { center: [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2], radius: Math.max(box[2] - box[0], box[3] - box[1]) / 2, prior: 0 });
    if (byPlanes) return { ...byPlanes, method: "planes", planes: planes.length, floorId: w.floorId };
  }
  return null;
}
export const scanFit = (w, scan, radius = null, planes = null) => FIT.drain(scanFitSteps(w, scan, radius, planes));
/** scanFit that waits between slices of work, so that the camera's frames go on during the math. */
export const scanFitAsync = (w, scan, radius, planes, pause) => FIT.drainAsync(scanFitSteps(w, scan, radius, planes), pause);

/** The walk after a scan's fit: the alignment is locked at once, from the pose that the scan was made at, and the scan is done with its
 *  verdict, or failed where there is no fit. The fit gives the place on the plan of the camera at the scan's start (scan.start, in the
 *  tracking frame) and the turn of the camera's frame onto the plan. That is the whole alignment, so it holds whatever the phone does
 *  after the scan, and no later pose can lose the place or the angle. */
export function scanApply(w, scan, fit) {
  const failed = { ...w, scan: { ...idleScan(), state: "failed", n: scan.n, cover: scan.cover, moved: scan.moved } };
  if (!fit || !scan.start) return failed;
  // The fit says on which floor the walls fit best, and the walk goes to that floor.
  const floorId = fit.floorId || w.floorId, zBase = typeof w.elev[floorId] === "number" ? w.elev[floorId] : 0;
  const floorY = w.floorKnown ? 0 : scan.start[1] - PHONE_FALLBACK_M;
  const c = Math.cos(fit.turn), s = Math.sin(fit.turn), L = 1.5, sx = scan.start[0], sz = scan.start[2];
  let al = null;
  try { al = G.alignFromPins([sx, sz], [fit.x, fit.y], [sx + L, sz], [fit.x + L * c, fit.y + L * s], zBase, floorY); } catch (_e) { return failed; }
  // The best fit is always used: the walk never refuses a place for want of a good enough match. The house shows from now on, so that
  // the person can see how it lies on the real walls.
  const marker = w.pose && w.pose.fwd ? FIT.markerFromFit(fit, w.pose.fwd) : w.marker;
  return { ...w, floorId, phase: "aligned", locked: al, dx: 0, dy: 0, deg: 0, error: "", marker, estimated: false, showHouse: true, panel: "plan", cloud: null,
    scan: { state: "done", n: scan.n, cover: scan.cover, verdict: scan.cover < SCAN_NARROW_COVER ? "narrow" : FIT.verdictOf(fit), moved: scan.moved, inliers: fit.inliers, total: fit.n } };
}

/** The record of one scan for the server, so that a real scan can be replayed offline: what the fit read (the depth samples with the
 *  phone's offset, the planes, the walls of the house at the camera's height, the guess) and what it gave. Numbers are rounded. */
export function scanRecord(w, scan, fit, planes) {
  const r4 = (v) => Math.round(v * 10000) / 10000, r3 = (v) => Math.round(v * 1000) / 1000;
  const zBase = typeof w.elev[w.floorId] === "number" ? w.elev[w.floorId] : 0;
  const camH = w.floorKnown && scan.start ? scan.start[1] : PHONE_FALLBACK_M;
  const segs = w.house && w.house.pos ? Array.from(FIT.wallSegments(w.house.pos, zBase + camH), r3) : [];
  return {
    version: 1, floor: w.floorId, floor_known: !!w.floorKnown, floor_base: zBase, cam_h: r3(camH), estimate: w.estimate ? [r3(w.estimate.x), r3(w.estimate.y), w.estimate.floorId] : null,
    start: (scan.start || []).map(r4), cover: r3(scan.cover || 0), moved: !!scan.moved,
    samples: (scan.samples || []).map((s) => [...s.dir.map(r4), r4(s.scale), r4(s.depth), ...(s.off || [0, 0, 0]).map(r4)]),
    planes: (planes || []).map((p) => ({ a: p.a.map(r4), b: p.b.map(r4), len: r4(p.len), angle: r4(p.angle), y0: r4(p.y0), y1: r4(p.y1) })),
    segs,
    fit: fit ? { x: r4(fit.x), y: r4(fit.y), turn: r4(fit.turn), cost: r4(fit.cost), inliers: fit.inliers, n: fit.n, gap: Number.isFinite(fit.gap) ? r4(fit.gap) : null, method: fit.method, planes: fit.planes || 0 } : null,
  };
}

/** The house is shown or hidden. It starts hidden, so that the screen shows the camera and the controls, and the house shows once a
 *  place is found or locked. */
export function setShowHouse(w, on) { return { ...w, showHouse: on === undefined ? !w.showHouse : !!on }; }
/** The details (the log, the frame rate, the wall ahead) are shown or hidden. */
export function setDebug(w) { return { ...w, debug: !w.debug }; }

/** The scan is ended by hand: it goes to the fit with what it has, if that is enough samples, else it is cancelled. */
export function scanFinish(scan) {
  return scan.samples.length >= 8 ? { ...scan, state: "fitting" } : { samples: [], ...idleScan() };
}
// The one HTML escape (views/util_html.js): it keeps 0 and escapes '.
const { esc } = await import(`./util_html.js${new URL(import.meta.url).search}`);

export const PHONE_FALLBACK_M = 1.4;
export const VIEW_BELOW_M = 1.9;      // with no floor bases known, the house is drawn from this far under the camera's height ...
export const VIEW_ABOVE_M = 0.9;      // ... to this far over it, so the floors above and below do not cover the view
export const BAND_BELOW_M = 0.4;      // with the floors' bases known, the band is the camera's floor: this far under its base ...
export const BAND_ABOVE_M = 2.45;     // ... to this far over it. It moves only when the camera changes floor, so a wall's top does not shimmer.
export const DEPTH_NEAR_M = 0.1, DEPTH_FAR_M = 40;   // the session's depth range: a narrow one gives the layer's depth buffer its precision

/** The band of the house's heights that is drawn: {zmin, zmax}, from the camera's height hz in the house. The camera's floor is
 *  the highest floor whose base is at least 0.3 m under the camera; that floor's band does not move with the camera's height.
 *  With no floor bases, the band follows the height. */
export function bandOf(w, hz) {
  const bases = (w.floors || []).map((f) => f.base).filter((b) => typeof b === "number");
  if (!bases.length) return { zmin: hz - VIEW_BELOW_M, zmax: hz + VIEW_ABOVE_M };
  const under = bases.filter((b) => b <= hz - 0.3);
  const base = under.length ? Math.max(...under) : Math.min(...bases);
  return { zmin: base - BAND_BELOW_M, zmax: base + BAND_ABOVE_M };
}
export const NUDGE_STEPS = { fine: { m: 0.1, deg: 2 }, coarse: { m: 0.5, deg: 15 } };
export const PLAN_W = 320;
export const PLAN_H = 220;
export const START_HEADING_DEG = 270;  // facing up the page, until the person turns the arrow
const OPACITY_MIN = 0.1, OPACITY_MAX = 0.9;
export const DEPTH_EVERY_MS = 100;
export const DEPTH_AFTER_FRAMES = 10;  // the depth sensor is first read this many frames after the camera tracks (a read of the phone's depth map takes under 1 ms)

/** The frame rate over the last second: the returned function takes a frame's time in ms and gives the frames a second. */
export function makeMeter(windowMs = 1000) {
  const times = [];
  return (time) => {
    times.push(time);
    while (times.length > 1 && time - times[0] > windowMs) times.shift();
    return times.length > 1 && time > times[0] ? (times.length - 1) / ((time - times[0]) / 1000) : 0;
  };
}
// The overlay's colours as rgb() values, which the views' ratchet on hex colours does not count.
const GREEN = "rgb(82,183,136)", AMBER = "rgb(245,158,11)", BLUE = "rgb(96,165,250)", MINT = "rgb(159,227,192)";

const isPoly = (g) => g && g.type === "poly" && Array.isArray(g.points_m) && g.points_m.length >= 3;

// ── the state of the walk ──

/** The floors that have a room outline, lowest first: [{id, base, rooms}]. base is null where the model holds no elevation. */
export function floorsOf(rooms, elevations) {
  const seen = new Map();
  for (const g of Object.values(rooms || {})) {
    if (!isPoly(g) || !g.floor_id) continue;
    seen.set(g.floor_id, (seen.get(g.floor_id) || 0) + 1);
  }
  const base = (id) => { const v = (elevations || {})[id]; return typeof v === "number" && Number.isFinite(v) ? v : null; };
  return [...seen.entries()].map(([id, n]) => ({ id, base: base(id), rooms: n }))
    .sort((a, b) => (a.base === null) - (b.base === null) || (a.base ?? 0) - (b.base ?? 0) || (a.id < b.id ? -1 : 1));
}

/** The middle of the outlines of one floor, or null where it has none. */
function middleOf(rooms, floorId) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of Object.values(rooms || {})) {
    if (!isPoly(g) || g.floor_id !== floorId) continue;
    for (const [x, y] of g.points_m) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  return Number.isFinite(x0) ? [(x0 + x1) / 2, (y0 + y1) / 2] : null;
}

/** The start of a walk on a model ({room_geometry_m, floor_elevations}). floorKnown: the session's reference space is
 *  `local-floor`, so the floor is at height 0 of the camera's frame. estimate: where PadSpan puts the phone now,
 *  {x_m, y_m, floor_id}, or null. The marker (the place that the person says the phone is at, and its heading) starts there,
 *  else in the middle of the first floor. phase: place (the marker follows the person's hand, the house shows from the phone's
 *  view) or aligned (the alignment is kept, and the nudge moves it). */
export function newWalk(model, floorKnown = true, estimate = null) {
  const rooms = (model && model.room_geometry_m) || {}, elev = (model && model.floor_elevations) || {};
  const floors = floorsOf(rooms, elev);
  const start = floors.find((f) => f.base === 0) || floors[0];
  const est = estimate && Number.isFinite(estimate.x_m) && Number.isFinite(estimate.y_m) ? estimate : null;
  const onFloor = est && floors.some((f) => f.id === est.floor_id) ? est.floor_id : "";
  const floorId = onFloor || (start ? start.id : "");
  const mid = est && onFloor ? [est.x_m, est.y_m] : middleOf(rooms, floorId) || [0, 0];
  return { rooms, elev, floors, floorId, floorKnown, phase: "place", marker: { x: mid[0], y: mid[1], deg: START_HEADING_DEG },
    estimate: est && onFloor ? { x: est.x_m, y: est.y_m, floorId: est.floor_id } : null,
    estimated: !!(est && onFloor), locked: null, dx: 0, dy: 0, deg: 0, pose: null, tracking: "none", opacity: 0.85, step: "fine",
    panel: "plan", error: "", house: null, showHouse: false, debug: false };
}

export function setFloor(w, id) { return w.floors.some((f) => f.id === id) ? { ...w, floorId: id } : w; }
export function setPanel(w, name) { return { ...w, panel: w.panel === name ? "none" : name }; }
export function setStep(w, name) { return NUDGE_STEPS[name] ? { ...w, step: name } : w; }
export function setOpacity(w, delta) {
  return { ...w, opacity: Math.min(OPACITY_MAX, Math.max(OPACITY_MIN, Math.round((w.opacity + delta) * 100) / 100)) };
}

/** The direction that the camera looks in, in the camera frame's (x, z): the quaternion q turns (0, 0, -1). */
export function forwardOf(q) {
  if (!q) return null;
  const { x, y, z, w } = q;
  return [-2 * (x * z + w * y), -(1 - 2 * (x * x + y * y))];
}

/** The direction that the camera looks in, in the camera frame, as a unit [x, y, z]. */
export function forward3(q) {
  if (!q) return null;
  const { x, y, z, w } = q;
  return [-2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y))];
}

/** One frame's pose, or null where the session gave none. pose: {x, y, z, emulated, q, depth}. depth is the distance in metres
 *  that the depth sensor reads at the middle of the view, or null. tracking: none | ok | emulated | lost. trackedFrames counts
 *  the frames with a tracked pose. */
export function onPose(w, pose) {
  if (!pose) return { ...w, tracking: w.pose ? "lost" : "none" };
  const tracking = pose.emulated ? "emulated" : "ok";
  const depth = typeof pose.depth === "number" && Number.isFinite(pose.depth) && pose.depth > 0 ? pose.depth : null;
  return { ...w, pose: { x: pose.x, y: pose.y, z: pose.z, fwd: forwardOf(pose.q), dir: forward3(pose.q), depth }, tracking,
    trackedFrames: (w.trackedFrames || 0) + (tracking === "ok" ? 1 : 0), depthReads: (w.depthReads || 0) + (depth !== null ? 1 : 0) };
}

/** The alignment that the marker and the camera's pose give now, or null while the camera does not track or looks up or down. */
export function liveAlignment(w) {
  if (w.tracking !== "ok" || !w.pose || !w.pose.fwd) return null;
  const zBase = typeof w.elev[w.floorId] === "number" ? w.elev[w.floorId] : 0;
  const floorY = w.floorKnown ? 0 : w.pose.y - PHONE_FALLBACK_M;
  try { return G.alignFromPose([w.pose.x, w.pose.z], w.pose.fwd, [w.marker.x, w.marker.y], w.marker.deg, zBase, floorY); }
  catch (_e) { return null; }
}

/** The alignment to draw with: the live one while placing, the kept one with the nudge after. */
export function alignmentOf(w) {
  return w.phase === "aligned" && w.locked ? G.nudged(w.locked, w.dx, w.dy, w.deg) : w.phase === "place" ? liveAlignment(w) : null;
}

/** A tap on the plan at [x, y] (the plan's metres) puts the marker there, while placing. */
export function tapPlan(w, plan) {
  return w.phase === "place" ? { ...w, marker: { ...w.marker, x: plan[0], y: plan[1] }, estimated: false } : w;
}

/** A nudge: left, right, up, down (on the plan) or cw, ccw (a turn). While placing it moves the marker, and after the lock it
 *  moves the kept alignment in the same way: the phone's place on the plan moves, so the house moves the other way on screen. */
export function nudgeBy(w, dir) {
  const s = NUDGE_STEPS[w.step];
  const d = { left: [-s.m, 0, 0], right: [s.m, 0, 0], up: [0, -s.m, 0], down: [0, s.m, 0], cw: [0, 0, s.deg], ccw: [0, 0, -s.deg] }[dir];
  if (!d) return w;
  if (w.phase === "place") return { ...w, marker: { x: w.marker.x + d[0], y: w.marker.y + d[1], deg: (w.marker.deg + d[2] + 360) % 360 }, estimated: false };
  return { ...w, dx: w.dx + d[0], dy: w.dy + d[1], deg: w.deg + d[2] };
}

/** Lock the alignment as it is now (the phone held still where the marker says). Refused with `error` while the camera does not
 *  track or looks up or down. */
export function lockWalk(w) {
  if (w.phase !== "place") return w;
  const al = liveAlignment(w);
  if (!al) return { ...w, error: w.tracking !== "ok" ? "need_tracking" : "tilted" };
  return { ...w, phase: "aligned", locked: al, dx: 0, dy: 0, deg: 0, error: "", showHouse: true, panel: "none", cloud: null };
}

/** Back to placing, with the marker where the kept alignment puts the phone now. */
export function placeAgain(w) {
  const h = here(w), hd = headingOnPlan(w);
  const marker = h ? { x: h[0], y: h[1], deg: hd ? ((Math.atan2(hd[1], hd[0]) * 180) / Math.PI + 360) % 360 : w.marker.deg } : w.marker;
  return { ...w, phase: "place", locked: null, dx: 0, dy: 0, deg: 0, marker, error: "", scan: idleScan() };
}

/** The camera in the house's metres: [x, y, z], or null before the alignment or without a pose. */
export function here(w) {
  const al = alignmentOf(w);
  return al && w.pose ? G.toHouse(al, w.pose.x, w.pose.y, w.pose.z) : null;
}

/** The direction the camera looks in, on the plan: a unit [dx, dy], or null. */
export function headingOnPlan(w) {
  const al = alignmentOf(w);
  if (!al || !w.pose || !w.pose.fwd) return null;
  const [fx, fz] = w.pose.fwd, n = Math.hypot(fx, fz);
  if (n < 1e-6) return null;
  return [(al.cos * fx - al.sin * fz) / n, (al.sin * fx + al.cos * fz) / n];
}

/** What the page tells the person now: a code that the overlay turns into words. */
export function stageOf(w) {
  if (w.tracking !== "ok") return w.tracking === "lost" ? "lost" : "wait_tracking";
  if (w.phase === "aligned") return "aligned";
  return w.error === "tilted" || !liveAlignment(w) ? "tilted" : "place";
}

/** When the depth sensor may be read: with the person's option on, after the camera has tracked for DEPTH_AFTER_FRAMES frames. */
export function depthDue(w) { return !!w.depthOn && (w.trackedFrames || 0) >= DEPTH_AFTER_FRAMES; }

/** The distance along a ray to the nearest triangle of the house, or null. origin and dir are [x, y, z] in the house's metres, dir a
 *  unit vector. pos holds 9 numbers a triangle. Triangles wholly outside [zmin, zmax] are the ones that are not drawn. */
export function rayHitTriangles(origin, dir, pos, zmin = -Infinity, zmax = Infinity) {
  let best = null;
  const [ox, oy, oz] = origin, [dx, dy, dz] = dir;
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const z0 = pos[i + 2], z1 = pos[i + 5], z2 = pos[i + 8];
    if ((z0 < zmin && z1 < zmin && z2 < zmin) || (z0 > zmax && z1 > zmax && z2 > zmax)) continue;
    const ax = pos[i], ay = pos[i + 1];
    const e1x = pos[i + 3] - ax, e1y = pos[i + 4] - ay, e1z = z1 - z0, e2x = pos[i + 6] - ax, e2y = pos[i + 7] - ay, e2z = z2 - z0;
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - z0;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < 0 || u > 1) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (dx * qx + dy * qy + dz * qz) * inv;
    if (v < 0 || u + v > 1) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > 1e-6 && (best === null || t < best)) best = t;
  }
  return best;
}

/** The check of the house against the depth sensor: the distance to the wall straight ahead as the sensor reads it, and as the
 *  house model says it along the same ray. {measured, model, diff}, each null where unknown. */
export function aheadCheck(w) {
  const measured = w.pose ? w.pose.depth : null;
  const al = alignmentOf(w), h = here(w);
  let model = null;
  if (al && h && w.pose && w.pose.dir && w.house && w.house.pos) {
    const o = [w.pose.x, w.pose.y, w.pose.z], d = w.pose.dir;
    const h2 = G.toHouse(al, o[0] + d[0], o[1] + d[1], o[2] + d[2]);
    const v = [h2[0] - h[0], h2[1] - h[1], h2[2] - h[2]], n = Math.hypot(...v);
    if (n > 1e-9) model = rayHitTriangles(h, v.map((c) => c / n), w.house.pos, bandOf(w, h[2]).zmin, bandOf(w, h[2]).zmax);
  }
  return { measured, model, diff: measured !== null && model !== null ? measured - model : null };
}

// ── the plan that takes the marker ──

/** The view of one floor's outlines in a w by h pixel box: {s, ox, oy, minX, minY}, or null where the floor has no outline. */
export function planView(rooms, floorId, w = PLAN_W, h = PLAN_H, pad = 8) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of Object.values(rooms || {})) {
    if (!isPoly(g) || g.floor_id !== floorId) continue;
    for (const [x, y] of g.points_m) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  if (!Number.isFinite(x0)) return null;
  const sx = (w - 2 * pad) / Math.max(x1 - x0, 1e-6), sy = (h - 2 * pad) / Math.max(y1 - y0, 1e-6), s = Math.min(sx, sy);
  return { s, minX: x0, minY: y0, ox: pad + ((w - 2 * pad) - (x1 - x0) * s) / 2, oy: pad + ((h - 2 * pad) - (y1 - y0) * s) / 2, w, h };
}
export const toPx = (v, x, y) => [v.ox + (x - v.minX) * v.s, v.oy + (y - v.minY) * v.s];
export const toPlan = (v, px, py) => [v.minX + (px - v.ox) / v.s, v.minY + (py - v.oy) / v.s];

/** A tap on an svg that shows a W by H box with `meet` fitting, in a rect on the screen, as a point of that box. */
export function tapToBox(rect, W, H, clientX, clientY) {
  const s = Math.min(rect.width / W, rect.height / H);
  return [(clientX - rect.left - (rect.width - W * s) / 2) / s, (clientY - rect.top - (rect.height - H * s) / 2) / s];
}

/** The plan as svg text: the floor's outlines, the pins, and the camera with its heading. */
export function planSvg(w) {
  const v = planView(w.rooms, w.floorId);
  if (!v) return "";
  const parts = [];
  for (const [room, g] of Object.entries(w.rooms)) {
    if (!isPoly(g) || g.floor_id !== w.floorId) continue;
    const d = g.points_m.map(([x, y], i) => `${i ? "L" : "M"}${toPx(v, x, y).map((n) => n.toFixed(1)).join(" ")}`).join("") + "Z";
    parts.push(`<path d="${d}" fill="rgba(82,183,136,.18)" stroke="${MINT}" stroke-width="1"><title>${esc(room)}</title></path>`);
  }
  // The person: a dot and an arrow along the heading. The marker is amber while placing, the camera is blue after the lock.
  const person = (px, py, d, color) => {
    const [x, y] = toPx(v, px, py);
    if (d) parts.push(`<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + d[0] * 24).toFixed(1)}" y2="${(y + d[1] * 24).toFixed(1)}" stroke="${color}" stroke-width="4"/>`);
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="${color}" stroke="#fff"/>`);
  };
  if (w.phase === "place") {
    const th = (w.marker.deg * Math.PI) / 180;
    person(w.marker.x, w.marker.y, [Math.cos(th), Math.sin(th)], AMBER);
  } else {
    const h = here(w);
    if (h) person(h[0], h[1], headingOnPlan(w), BLUE);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PLAN_W} ${PLAN_H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">${parts.join("")}</svg>`;
}

// ── the overlay ──

const STAGE_TEXT = {
  wait_tracking: () => t("Wait for the camera to track the phone. Move the phone slowly."),
  lost: () => t("The camera lost track. Move the phone slowly until it finds the room again."),
  place: () => t("Put the marker on the plan where the phone is, and turn its arrow the way the phone points. The house shows from the phone's view. When its walls lie on the real walls, press Lock."),
  tilted: () => t("Hold the phone level, pointing at a wall, so that its heading is known."),
  aligned: () => t("The house is locked. A wall of the house that lies off the real wall shows the error. Nudge the house until they fit."),
};
const TRACK_TEXT = {
  none: () => t("No tracking yet"), ok: () => t("Tracking"), emulated: () => t("Tracking (estimated)"), lost: () => t("Tracking lost"),
};

const BTN = "padding:10px 12px;font-size:15px;border-radius:8px;border:1px solid rgba(255,255,255,.5);background:rgba(20,30,40,.75);color:#fff;touch-action:manipulation";

/** The overlay as DOM, with the walk's handlers: h = {onTap(plan), onAction(name, arg)}. {root, update(w)}. doc is a document. */
export function buildHud(doc, h) {
  const mk = (tag, style, text) => { const n = doc.createElement(tag); if (style) n.style.cssText = style; if (text !== undefined) n.textContent = text; return n; };
  const button = (label, fn, style = "") => { const b = mk("button", BTN + style, label); b.addEventListener("click", fn); return b; };
  const root = mk("div", "position:fixed;inset:0;display:flex;flex-direction:column;justify-content:space-between;font:14px system-ui,sans-serif;color:#fff;pointer-events:none;padding:env(safe-area-inset-top,0px) 8px env(safe-area-inset-bottom,0px)");
  // The overlay's touches must not also select in the AR scene.
  root.addEventListener("beforexrselect", (e) => e.preventDefault());
  const solid = "pointer-events:auto;background:rgba(0,0,0,.6);border-radius:10px;padding:8px;";

  const top = mk("div", solid + "margin-top:8px");
  const status = mk("div", "font-weight:600;line-height:1.35", "");
  const track = mk("div", "font-size:12px;opacity:.85;margin-top:2px", "");
  const ahead = mk("div", "font-size:12px;opacity:.85;margin-top:2px", "");
  const fault = mk("div", "font-size:12px;margin-top:2px;color:rgb(252,165,165)", "");
  // What the session did, for a person who reads out a problem: the frames and the last events, in the overlay itself.
  const logBox = mk("div", "font:10px monospace;white-space:pre-wrap;opacity:.8;margin-top:4px", "");
  // The recording of the walk: what it is doing, and the buttons for the step it is at.
  const recText = mk("div", "font-size:13px;margin-top:6px;line-height:1.4", "");
  const recBar = mk("div", "display:flex;gap:6px;flex-wrap:wrap;margin-top:6px");
  const recBtn = (label, name, extra = "") => { const b = button(label, () => h.onAction(name), extra); recBar.appendChild(b); return b; };
  const bRecord = recBtn(t("Record"), "record", ";border-color:" + GREEN), bStop = recBtn(t("Stop"), "stop", ";border-color:rgb(248,113,113)");
  const bSave = recBtn(t("Save"), "save", ";border-color:" + GREEN), bDiscard = recBtn(t("Discard"), "discard"), bUndo = recBtn(t("Undo"), "undo");
  const bar = mk("div", "display:flex;gap:6px;flex-wrap:wrap;margin-top:8px");
  const btnPlan = button(t("Plan"), () => h.onAction("panel", "plan"));
  const btnNudge = button(t("Adjust"), () => h.onAction("panel", "nudge"));
  const btnHouse = button(t("Show house"), () => h.onAction("house"));
  bar.appendChild(btnPlan); bar.appendChild(btnNudge); bar.appendChild(btnHouse);
  const btnLock = button(t("Lock"), () => h.onAction("lock"), ";border-color:" + GREEN);
  bar.appendChild(btnLock);
  bar.appendChild(button(t("Exit AR"), () => h.onAction("exit"), ";border-color:rgb(248,113,113)"));
  const btnDebug = button(t("Details"), () => h.onAction("debug"), ";padding:10px 8px;font-size:12px;opacity:.7");
  bar.appendChild(btnDebug);
  // The scan: the phone finds its place from the walls that its depth sensor sees while the person turns on the spot.
  const scanText = mk("div", "font-size:13px;margin-top:6px;line-height:1.4", "");
  const scanBar = mk("div", "display:flex;gap:6px;margin-top:6px");
  const bScan = button(t("Find my place"), () => h.onAction("scan"), ";border-color:" + AMBER);
  const bScanDone = button(t("Done"), () => h.onAction("scanDone"), ";border-color:" + GREEN);
  const bScanCancel = button(t("Cancel"), () => h.onAction("scanCancel"));
  scanBar.appendChild(bScan); scanBar.appendChild(bScanDone); scanBar.appendChild(bScanCancel);
  top.appendChild(status); top.appendChild(track); top.appendChild(ahead); top.appendChild(fault); top.appendChild(scanText); top.appendChild(scanBar); top.appendChild(recText); top.appendChild(recBar); top.appendChild(logBox); top.appendChild(bar);

  const bottom = mk("div", "");
  const planBox = mk("div", solid + "margin-bottom:8px");
  const floors = mk("div", "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px");
  const planArea = mk("div", `height:${PLAN_H}px;max-height:38vh;touch-action:manipulation`);
  planArea.addEventListener("click", (ev) => {
    if (!planArea.__view) return;
    const rect = planArea.getBoundingClientRect();
    const [bx, by] = tapToBox(rect, PLAN_W, PLAN_H, ev.clientX, ev.clientY);
    h.onTap(toPlan(planArea.__view, bx, by));
  });
  planBox.appendChild(floors); planBox.appendChild(planArea);

  const nudgeBox = mk("div", solid + "margin-bottom:8px");
  const grid = mk("div", "display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-width:260px;margin:0 auto");
  const cell = (label, dir) => button(label, () => h.onAction("nudge", dir));
  [["⟲", "ccw"], ["▲", "up"], ["⟳", "cw"], ["◀", "left"], ["", ""], ["▶", "right"]].forEach(([l, d]) => (d ? grid.appendChild(cell(l, d)) : grid.appendChild(mk("div"))));
  grid.appendChild(mk("div")); grid.appendChild(cell("▼", "down")); grid.appendChild(mk("div"));
  const steps = mk("div", "display:flex;gap:6px;justify-content:center;margin-top:8px");
  const btnFine = button(t("Fine steps"), () => h.onAction("step", "fine"));
  const btnCoarse = button(t("Coarse steps"), () => h.onAction("step", "coarse"));
  steps.appendChild(btnFine); steps.appendChild(btnCoarse);
  steps.appendChild(button(t("Fainter"), () => h.onAction("opacity", -0.1)));
  steps.appendChild(button(t("Stronger"), () => h.onAction("opacity", 0.1)));
  const nudged = mk("div", "text-align:center;font-size:12px;opacity:.85;margin-top:6px", "");
  nudgeBox.appendChild(grid); nudgeBox.appendChild(steps); nudgeBox.appendChild(nudged);
  bottom.appendChild(planBox); bottom.appendChild(nudgeBox);
  root.appendChild(top); root.appendChild(bottom);

  let floorKey = "";
  const update = (w) => {
    const stage = stageOf(w);
    status.textContent = STAGE_TEXT[stage]();
    const hr = here(w);
    track.textContent = TRACK_TEXT[w.tracking]() + (hr ? "  ·  " + t("x {x} m, y {y} m, height {z} m", { x: hr[0].toFixed(2), y: hr[1].toFixed(2), z: hr[2].toFixed(2) }) : "");
    // Only what matters for the step shows. The frame rate, the log and the wall ahead are details, shown when the person asks.
    if (w.debug) track.textContent += "  ·  " + t("{n} Hz", { n: (w.hz || 0).toFixed(0) });
    fault.textContent = w.fault ? t("Fault: {why}", { why: w.fault }) : "";
    logBox.style.display = w.debug ? "" : "none";
    logBox.textContent = w.debug ? [w.beat || "", ...(w.log || [])].filter(Boolean).join("\n") : "";
    ahead.style.display = w.depthOn && w.debug ? "block" : "none";
    if (w.depthOn && w.debug) {
      const ck = aheadCheck(w);
      ahead.textContent = !depthDue(w) ? t("Depth: waiting for the camera to settle")
        : ck.measured === null ? t("Depth: no reading")
          : ck.model === null ? t("Wall ahead: {m} m measured", { m: ck.measured.toFixed(2) })
            : t("Wall ahead: {m} m measured, {h} m in the house, {d} m apart", { m: ck.measured.toFixed(2), h: ck.model.toFixed(2), d: Math.abs(ck.diff).toFixed(2) });
    }
    btnDebug.style.borderColor = w.debug ? GREEN : "rgba(255,255,255,.5)";
    btnHouse.textContent = w.showHouse ? t("Hide house") : t("Show house");
    const sc = w.scan || idleScan(), scanOn = !!w.depthOn && w.phase === "place";
    scanBar.style.display = scanOn ? "" : "none";
    scanText.style.display = scanOn || (!!w.depthOn && w.phase === "aligned" && sc.state === "done") ? "" : "none";
    bScan.style.display = sc.state === "scanning" ? "none" : "";
    bScanDone.style.display = bScanCancel.style.display = sc.state === "scanning" ? "" : "none";
    bScan.disabled = w.tracking !== "ok" || sc.state === "fitting";
    const pitch = pitchDeg(w.pose && w.pose.dir), tilted = pitch !== null && Math.abs(pitch) >= LEVEL_DEG;
    scanText.textContent = sc.state === "scanning" ? t("Scanning: {n} samples, {pc}% of the way round. Turn slowly on the spot, all the way round.", { n: sc.n, pc: Math.round(sc.cover * 100) })
      + (tilted ? " " + t("Hold the phone level, so that the rays hit the walls and not the floor or the ceiling.") : " " + t("Green rays: keep them on the walls, not on furniture."))
      : sc.state === "fitting" ? t("Working out the place…")
        : sc.state === "failed" ? t("The scan found no place. Try again from the middle of a room.")
          : sc.state === "done" ? (sc.verdict === "narrow" ? t("The scan saw only {pc}% of the way round, so the place and the turn are less sure. Press Place again and turn slowly on the spot, all the way round.",{ pc: Math.round(sc.cover * 100) })
            : sc.verdict === "unsure" ? t("The phone is placed and locked at the most likely place, but another place fits about as well. Check the house against the real walls. If it does not lie on them, press Place again.")
            : t("The phone is placed and locked at the most likely place. Check that the house lies on the real walls. If it does not, press Place again.")) + (sc.moved ? " " + t("The phone moved during the scan, so the place is less sure.") : "")
            : "";
    const rec = w.rec || null, rs = rec ? rec.state : "";
    btnLock.textContent = w.phase === "place" ? t("Lock") : t("Place again");
    btnLock.disabled = (w.phase === "place" && stage !== "place") || rs === "recording";
    recText.style.display = recBar.style.display = rec ? "" : "none";
    if (rec) {
      const show = (b, on) => { b.style.display = on ? "" : "none"; };
      show(bRecord, (rs === "idle" || rs === "saved") && w.phase === "aligned"); show(bStop, rs === "recording");
      show(bSave, rs === "review" && rec.preview && rec.preview.count > 0); show(bDiscard, rs === "review" || rs === "error"); show(bUndo, rs === "saved");
      const p = rec.preview, st = rec.stats;
      recText.textContent = rs === "recording" ? t("Recording: {readings} readings, {poses} poses. Walk slowly, and stop when done.", { readings: st ? st.readings : 0, poses: st ? st.poses : 0 })
        : rs === "review" ? (p.count > 0 ? t("{n} points to save, {o} left out because no room holds them.", { n: p.count, o: p.flags.outside }) : t("The walk made no points to save: {o} fell outside every room.", { o: p.flags.outside }))
          : rs === "saved" ? t("Saved {n} points.", { n: rec.saved.added })
            : rs === "error" ? t("Recording failed: {why}", { why: rec.error })
              : rec.undone !== undefined ? t("The walk's {n} points were removed.", { n: rec.undone })
                : w.phase === "aligned" ? t("Walk through the house to record it, then press Stop.") : t("Lock the house, then record.");
    }
    planBox.style.display = w.panel === "plan" ? "block" : "none";
    nudgeBox.style.display = w.panel === "nudge" ? "block" : "none";
    nudged.textContent = w.phase === "place"
      ? t("Marker x {x} m, y {y} m, facing {deg}°", { x: w.marker.x.toFixed(1), y: w.marker.y.toFixed(1), deg: w.marker.deg.toFixed(0) })
      : t("Shift {dx} m, {dy} m, turn {deg}°", { dx: w.dx.toFixed(1), dy: w.dy.toFixed(1), deg: w.deg.toFixed(0) });
    btnFine.style.borderColor = w.step === "fine" ? GREEN : "rgba(255,255,255,.5)";
    btnCoarse.style.borderColor = w.step === "coarse" ? GREEN : "rgba(255,255,255,.5)";
    const key = w.floors.map((f) => f.id).join("|") + "#" + w.floorId;
    if (key !== floorKey) {
      floorKey = key;
      floors.textContent = "";
      if (w.floors.length > 1) for (const f of w.floors) floors.appendChild(button(f.id, () => h.onAction("floor", f.id), f.id === w.floorId ? `;border-color:${GREEN}` : ""));
    }
    if (w.panel === "plan") {
      planArea.__view = planView(w.rooms, w.floorId);
      // The svg is written again only when it changed: a write each 200 ms makes the browser lay the overlay out again.
      const svg = planSvg(w);
      if (svg !== planArea.__svg) { planArea.__svg = svg; planArea.innerHTML = svg; }
    }
  };
  return { root, update };
}

// ── the drawing: plain WebGL on the session's own layer ──
// The walk page draws the house with a few lines of WebGL on the layer that the session gives, as the AR test does, and with no
// three.js. A first version that used three.js froze the camera about a second after the start on a phone, and the cause
// was not found. The AR test's own path ran at 28.7 Hz on the same phone (T0389 A322).
const VERT = "attribute vec3 aPos; attribute vec3 aCol; uniform mat4 uProj; uniform mat4 uView; uniform mat4 uModel; varying vec3 vCol; varying float vZ;\n"
  + "void main() { vCol = aCol; vZ = aPos.z; gl_Position = uProj * uView * uModel * vec4(aPos, 1.0); }";
const FRAG = "#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n"
  + "uniform float uAlpha; uniform float uZmin; uniform float uZmax; varying vec3 vCol; varying float vZ;\n"
  // The colours are the model's own, so that each wall, floor and piece of furniture reads as it does in the 3D house. The shading by
  // the surface's normal is already in the colour.
  + "void main() { if (vZ < uZmin || vZ > uZmax) discard;\n"
  + "  gl_FragColor = vec4(vCol * uAlpha, uAlpha); }";

const VERT_DOTS = "attribute vec3 aPos; uniform mat4 uProj; uniform mat4 uView; uniform float uSize; void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); gl_PointSize = uSize; }";
const FRAG_DOTS = "precision mediump float; uniform vec4 uColor; void main() { gl_FragColor = vec4(uColor.rgb * uColor.a, uColor.a); }";
const RAY_LEVEL = [0.35, 1.0, 0.5, 1.0], RAY_TILTED = [1.0, 0.7, 0.2, 1.0], DOT_COLOR = [1.0, 0.95, 0.4, 1.0];

/** The house as WebGL draws it, and the calibration rays over it. setHouse takes the triangles of live_aboard_export.js (positions in
 *  the house's metres, a colour for each corner) once. draw(layer, views, look) clears the layer to nothing, so that the camera shows,
 *  draws the house through look = {matrix (the alignment, alignmentMatrix), alpha, zmin, zmax} where look is not null, and then the
 *  overlay. A first pass of the house writes only depth and a second blends the colour where the depth is equal, so one surface shows,
 *  the nearest, at the alpha. The colours are premultiplied by the alpha. setOverlay takes the points that the rays hit and the rays,
 *  both in the camera's frame, and draws them with or without the house. */
export function makeHouseDrawer(gl) {
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const program = (vs, fs) => {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, vs));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(p)}`);
    return p;
  };
  const prog = program(VERT, FRAG), dots = program(VERT_DOTS, FRAG_DOTS);
  const at = { pos: gl.getAttribLocation(prog, "aPos"), col: gl.getAttribLocation(prog, "aCol") };
  const un = Object.fromEntries(["uProj", "uView", "uModel", "uAlpha", "uZmin", "uZmax"].map((n) => [n, gl.getUniformLocation(prog, n)]));
  const dl = { pos: gl.getAttribLocation(dots, "aPos"), proj: gl.getUniformLocation(dots, "uProj"), view: gl.getUniformLocation(dots, "uView"),
    size: gl.getUniformLocation(dots, "uSize"), color: gl.getUniformLocation(dots, "uColor") };
  const bufs = { pos: gl.createBuffer(), col: gl.createBuffer(), dots: gl.createBuffer(), rays: gl.createBuffer() };
  let vertices = 0, overlay = { points: 0, rays: 0, color: RAY_LEVEL };

  const drawHouse = (layer, views, look) => {
    gl.useProgram(prog);
    gl.disable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.enableVertexAttribArray(at.pos);
    gl.enableVertexAttribArray(at.col);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.pos); gl.vertexAttribPointer(at.pos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, bufs.col); gl.vertexAttribPointer(at.col, 3, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(un.uModel, false, look.matrix);
    gl.uniform1f(un.uAlpha, look.alpha);
    gl.uniform1f(un.uZmin, look.zmin);
    gl.uniform1f(un.uZmax, look.zmax);
    for (const view of views) {
      const vp = layer.getViewport(view);
      gl.viewport(vp.x, vp.y, vp.width, vp.height);
      gl.uniformMatrix4fv(un.uProj, false, view.projectionMatrix);
      gl.uniformMatrix4fv(un.uView, false, view.transform.inverse.matrix);
      // Pass 1: the depth of the nearest surface, no colour. Its depth is pushed back a little (polygon offset), so that the colour
      // pass, which draws where the depth is equal or nearer, shows the nearest surface only and does not drop out in patches where
      // two passes round differently.
      gl.colorMask(false, false, false, false); gl.depthMask(true); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND);
      gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.0, 1.0);
      gl.drawArrays(gl.TRIANGLES, 0, vertices);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      // Pass 2: the colour of that surface only, blended over the camera.
      gl.colorMask(true, true, true, true); gl.depthMask(false); gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, vertices);
    }
    gl.depthMask(true);
  };
  const drawOverlay = (layer, views) => {
    gl.useProgram(dots);
    gl.disable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enableVertexAttribArray(dl.pos);
    for (const view of views) {
      const vp = layer.getViewport(view);
      gl.viewport(vp.x, vp.y, vp.width, vp.height);
      gl.uniformMatrix4fv(dl.proj, false, view.projectionMatrix);
      gl.uniformMatrix4fv(dl.view, false, view.transform.inverse.matrix);
      if (overlay.rays) {
        gl.bindBuffer(gl.ARRAY_BUFFER, bufs.rays); gl.vertexAttribPointer(dl.pos, 3, gl.FLOAT, false, 0, 0);
        gl.uniform1f(dl.size, 1.0); gl.uniform4f(dl.color, ...overlay.color);
        gl.drawArrays(gl.LINES, 0, overlay.rays);
      }
      if (overlay.points) {
        gl.bindBuffer(gl.ARRAY_BUFFER, bufs.dots); gl.vertexAttribPointer(dl.pos, 3, gl.FLOAT, false, 0, 0);
        gl.uniform1f(dl.size, 6.0); gl.uniform4f(dl.color, ...DOT_COLOR);
        gl.drawArrays(gl.POINTS, 0, overlay.points);
      }
    }
  };
  return {
    setHouse(pos, col) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.col); gl.bufferData(gl.ARRAY_BUFFER, col, gl.STATIC_DRAW);
      vertices = Math.floor(pos.length / 3);
    },
    /** The rays are green while the phone is level and amber while it is not. Empty arrays draw nothing. */
    setOverlay(points, rays, level = true) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.dots); gl.bufferData(gl.ARRAY_BUFFER, points, gl.DYNAMIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.rays); gl.bufferData(gl.ARRAY_BUFFER, rays, gl.DYNAMIC_DRAW);
      overlay = { points: Math.floor(points.length / 3), rays: Math.floor(rays.length / 3), color: level ? RAY_LEVEL : RAY_TILTED };
    },
    draw(layer, views, look) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (look && vertices) drawHouse(layer, views, look);
      if (overlay.points || overlay.rays) drawOverlay(layer, views);
    },
    dispose() { for (const b of Object.values(bufs)) gl.deleteBuffer(b); gl.deleteProgram(prog); gl.deleteProgram(dots); },
  };
}

/** The AR walk. env: {win, nav, model, depth, sessionOptions(root)}. It asks for the session first, in the tap that started it,
 *  because a session needs that tap. Resolves {ok, frames, aligned, nudge, ...} when the person leaves, or {ok: false, error}. */
export async function startArWalk(env) {
  const doc = env.win.document;
  // The recording needs the server's commands and the beacon's addresses. Without them the walk only shows the house.
  const clockNow = () => (env.win.performance && env.win.performance.now ? env.win.performance.now() : Date.now()) / 1000;
  const rec = env.callWS && env.addresses && env.addresses.length ? R.createRecorder({ callWS: env.callWS, addresses: env.addresses, deviceId: env.deviceId || "", now: clockNow }) : null;
  let w = { ...newWalk(env.model, true, env.estimate || null), depthOn: !!env.depth, hz: 0, fault: "", house: env.house || null, rec };
  if (!w.floors.length) return { ok: false, error: "no_rooms" };
  if (!w.house || !w.house.triangles) return { ok: false, error: "no_house" };
  let session = null, frames = 0, done = false, finish = () => {};
  const ended = new Promise((resolve) => { finish = resolve; });
  const act = (name, arg) => {
    if (name === "exit") { if (session) session.end().catch(() => {}); return; }
    if (name === "panel") w = setPanel(w, arg);
    else if (name === "opacity") w = setOpacity(w, arg);
    else if (name === "scan" || name === "scanDone" || name === "scanCancel") scanAct(name === "scan" ? "start" : name === "scanDone" ? "done" : "cancel");
    else if (name === "house") w = setShowHouse(w);
    else if (name === "debug") w = setDebug(w);
    else if (["record", "stop", "save", "discard", "undo"].includes(name)) { runRec(name); return; }
    else if (name === "lock") w = w.phase === "place" ? lockWalk(w) : placeAgain(w);
    else if (name === "nudge") w = nudgeBy(w, arg);
    else if (name === "step") w = setStep(w, arg);
    else if (name === "floor") w = setFloor(w, arg);
    hud.update(w);
  };
  // The scan: while it runs, each depth read of the step adds its samples. When it has the way round, the fit runs after a short
  // pause (so that the overlay shows that it works), and the marker is put where the walls say the phone is.
  let scan = { samples: [], ...idleScan() };
  const planeMap = new Map();                      // the vertical planes that the session has detected during the scan, by plane
  const showScan = () => { w = { ...w, scan: { state: scan.state, n: scan.n, cover: scan.cover, verdict: scan.verdict || "", moved: scan.moved } }; };
  const startFit = () => {
    const later = env.win.setTimeout ? env.win.setTimeout.bind(env.win) : setTimeout;
    const pause = () => new Promise((resolve) => later(resolve, 0));
    // The scan's place in the tracking frame, its samples and its planes are saved before the math starts. The math then runs in slices
    // between the camera's frames, and the alignment that it gives is made from the saved place, so that nothing the phone does while
    // the math runs can move the house: the house is put into the tracking frame, and the tracking frame stays where it is.
    const saved = scan, planesSaved = [...planeMap.values()];
    log(`scan saved: start ${(saved.start || []).map((v) => v.toFixed(2)).join(" ")}, ${saved.n} samples, ${planesSaved.length} planes`);
    later(async () => {
      let fit = null;
      const t0 = Date.now();
      try { fit = await scanFitAsync(w, saved, null, planesSaved, pause); } catch (e) { log(`scan fit threw: ${(e && e.message) || e}`); }
      if (done) return;
      log(fit ? `scan fit by ${fit.method}${fit.planes ? ` (${fit.planes} planes)` : ""} x ${fit.x.toFixed(2)} y ${fit.y.toFixed(2)} turn ${((fit.turn * 180) / Math.PI).toFixed(0)}° floor ${fit.floorId} ${fit.inliers}/${fit.n} inliers, gap ${Number.isFinite(fit.gap) ? fit.gap.toFixed(4) : "none"}, ${Date.now() - t0} ms` : "scan fit: none");
      w = scanApply(w, saved, fit);
      scan = { samples: [], ...w.scan };
      // The record of the scan goes to the server, so that a scan that placed the house wrong can be replayed there. It is best effort.
      if (env.callWS) {
        try { Promise.resolve(env.callWS({ type: "padspan_ha/walk_scan_log", record: scanRecord(w, saved, fit, planesSaved) })).catch(() => {}); } catch (_e) { /* no record */ }
      }
      hud.update(w);
    }, 30);
  };
  // The scan's buttons: start, done (the fit runs with what the scan has) and cancel.
  const scanAct = (how) => {
    if (scan.state === "scanning") {
      if (how === "done") {
        const next = scanFinish(scan);
        scan = { ...next, cover: scan.cover, moved: scan.moved, n: scan.n };
        log(next.state === "fitting" ? `scan done by hand: ${scan.n} samples, ${Math.round(scan.cover * 100)}% round` : "scan cancelled: too few samples");
        showScan();
        if (scan.state === "fitting") startFit();
      } else { scan = { samples: [], ...idleScan() }; showScan(); }
      return;
    }
    if (how !== "start" || w.phase !== "place" || !w.depthOn || w.tracking !== "ok") return;
    scan = { samples: [], ...idleScan(), state: "scanning" };
    planeMap.clear();
    log("scan started");
    showScan();
  };
  // A step of the recording: the recorder keeps its own state, and the overlay is drawn again after it.
  const runRec = async (name) => {
    if (!rec) return;
    if (name === "record") { rec.undone = undefined; rec.start().then(() => hud.update(w)); hud.update(w); return; }
    const al = alignmentOf(w);
    if (name === "stop" && al) await rec.stop(R.pinsOf(al, G.toHouse));
    else if (name === "save") await rec.save();
    else if (name === "discard") await rec.discard();
    else if (name === "undo") await rec.undo();
    hud.update(w);
  };
  const hud = buildHud(doc, { onTap: (plan) => { w = tapPlan(w, plan); hud.update(w); }, onAction: act });
  hud.update(w);
  doc.body.appendChild(hud.root);
  try { session = await env.nav.xr.requestSession("immersive-ar", env.sessionOptions(hud.root)); }
  catch (e) { hud.root.remove(); return { ok: false, error: String((e && e.message) || e) }; }

  // The log: what the session did and when, kept in the walk's state and shown in the overlay. A timer, apart from the frame
  // loop, shows how many frames came and how long ago the last one was, so a loop that stopped shows as a number.
  const born = Date.now(), logLines = [];
  let lastFrameAt = 0;
  const log = (msg) => {
    logLines.push(`${((Date.now() - born) / 1000).toFixed(1)}s ${msg}`);
    if (logLines.length > 60) logLines.splice(4, 1);          // the first lines (the session, the features, the context) stay
    w = { ...w, log: logLines.length <= 10 ? logLines.slice() : [...logLines.slice(0, 4), "…", ...logLines.slice(-5)] };
  };
  const beat = env.win.setInterval ? env.win.setInterval(() => {
    w = { ...w, beat: t("{n} frames, last frame {ms} ms ago", { n: frames, ms: lastFrameAt ? Date.now() - lastFrameAt : "-" }) };
    try { hud.update(w); } catch (_e) { /* the overlay is gone */ }
  }, 500) : null;
  const onWinError = (ev) => log(`error: ${(ev && ev.message) || "?"}`);
  const onReject = (ev) => log(`rejected: ${String((ev && ev.reason && ev.reason.message) || (ev && ev.reason) || "?")}`);
  if (env.win.addEventListener) { env.win.addEventListener("error", onWinError); env.win.addEventListener("unhandledrejection", onReject); }
  const cleanup = () => {
    if (beat !== null && env.win.clearInterval) env.win.clearInterval(beat);
    if (env.win.removeEventListener) { env.win.removeEventListener("error", onWinError); env.win.removeEventListener("unhandledrejection", onReject); }
  };
  session.addEventListener("end", () => { log("session ended"); done = true; finish(); });
  session.addEventListener("visibilitychange", () => log(`visibility ${session.visibilityState}`));
  log(`session started, features ${Array.from(session.enabledFeatures || []).join(",") || "none"}`);

  let drawer = null;
  try {
    // The context is made XR compatible when it is made, as in the AR test that ran at 28.7 Hz on a phone.
    const canvas = doc.createElement("canvas");
    const gl = canvas.getContext("webgl", { xrCompatible: true, alpha: true, antialias: true, depth: true });
    if (!gl) throw new Error("no webgl context");
    if (gl.makeXRCompatible) await gl.makeXRCompatible();
    canvas.addEventListener("webglcontextlost", () => log("WEBGL CONTEXT LOST"));
    canvas.addEventListener("webglcontextrestored", () => log("webgl context restored"));
    session.updateRenderState({ baseLayer: new env.win.XRWebGLLayer(session, gl), depthNear: DEPTH_NEAR_M, depthFar: DEPTH_FAR_M });
    let space = null, spaceKind = "";
    for (const kind of ["local-floor", "local", "viewer"]) {
      try { space = await session.requestReferenceSpace(kind); spaceKind = kind; break; } catch (_e) { /* the next kind */ }
    }
    if (!space) throw new Error("no reference space");
    w = { ...w, floorKnown: spaceKind === "local-floor" };
    log(`reference space ${spaceKind}`);
    drawer = makeHouseDrawer(gl);
    drawer.setHouse(w.house.pos, w.house.col);
    log(`house ${w.house.triangles} triangles${w.house.partial ? " (still growing when taken)" : ""}`);
    let lastHud = 0, lastDepth = -1e9, depth = null, depthLogged = 0, lastDepthError = "", overlayKey = "", coneCache = null, coneLogged = 0;
    const meter = makeMeter();
    const step = (time, frame) => {
      frames += 1;
      lastFrameAt = Date.now();
      if (frames === 1) log("first frame");
      w = { ...w, hz: meter(time) };
      const vp = frame.getViewerPose(space);
      const p = vp ? vp.transform.position : null;
      // The depth sensor is read only when the person asked for it, after the camera has tracked for a while, and four times a
      // second at most. The first reads are timed and logged, so a read that takes long or throws shows in the overlay.
      if (depthDue(w) && time - lastDepth >= DEPTH_EVERY_MS) {
        lastDepth = time;
        depth = null;
        const t0 = Date.now();
        try {
          const di = vp && vp.views && vp.views[0] && frame.getDepthInformation ? frame.getDepthInformation(vp.views[0]) : null;
          if (di) depth = di.getDepthInMeters(0.5, 0.5);
          if (depthLogged < 5) { depthLogged += 1; log(`depth read ${Date.now() - t0} ms: ${di ? `${di.width}x${di.height}, ${depth === null ? "no value" : `${Number(depth).toFixed(2)} m`}` : "no information"}`); }
        } catch (e) {
          // A new kind of fault is logged each time it changes, so a depth read that fails does not fill the log.
          const why = String((e && e.message) || e);
          if (why !== lastDepthError) { lastDepthError = why; log(`depth read ${Date.now() - t0} ms threw: ${why}`); }
        }
      }
      const before = w.tracking;
      w = onPose(w, p ? { x: p.x, y: p.y, z: p.z, emulated: !!vp.emulatedPosition, q: vp.transform.orientation, depth } : null);
      if (w.tracking !== before) log(`tracking ${w.tracking}`);
      // While a scan runs, the depth map is read at a grid of points five times a second, and the camera's turn is kept with them.
      if (scan.state === "scanning" && vp && vp.views && vp.views[0] && frame.getDepthInformation && p && time - (scan.lastRead ?? -1e9) >= SCAN_EVERY_MS) {
        try {
          const view = vp.views[0], di = frame.getDepthInformation(view);
          if (di) {
            // The cone's points depend on the projection only, so the grid is made again only when the projection changes.
            const P = view.projectionMatrix, key = `${P[0]}|${P[5]}|${P[8]}|${P[9]}`;
            if (!coneCache || coneCache.key !== key) coneCache = { key, grid: FIT.coneGrid(P) };
            const tCone = Date.now(), kept = FIT.furthestInCone(coneCache.grid, (u, v) => di.getDepthInMeters(u, v), view.transform.orientation, [p.x, p.y, p.z]);
            if (coneLogged < 1) { coneLogged += 1; log(`scan cone read ${Date.now() - tCone} ms: ${coneCache.grid.length} points, ${kept ? `kept ${kept.depth.toFixed(2)} m` : "none at the height of a wall"}`); }
            scan = { ...scanAdd(scan, { projectionMatrix: P, orientation: view.transform.orientation }, kept ? [kept] : [], [p.x, p.y, p.z], time), lastRead: time };
            if (scan.state === "fitting") { log(`scan: ${scan.n} samples, ${Math.round(scan.cover * 100)}% round${scan.moved ? ", the phone moved" : ""}`); startFit(); }
          }
        } catch (e) { log(`scan read threw: ${(e && e.message) || e}`); scan = { samples: [], ...idleScan() }; }
        showScan();
      }
      // While a scan runs, the vertical planes that the session has detected are kept, each as its line on the floor plan. A plane that
      // changes replaces its line, and a plane that the session drops stays, since it was a wall when it was seen.
      if (scan.state === "scanning" && frame.detectedPlanes) {
        for (const plane of frame.detectedPlanes) {
          if (plane.orientation !== "vertical") continue;
          try {
            const pose = frame.getPose(plane.planeSpace, space), seg = pose ? FIT.planeSegment(pose.transform, plane.polygon) : null;
            if (seg) planeMap.set(plane, seg);
          } catch (_e) { /* the plane has no pose in this frame */ }
        }
      }
      // The overlay: while a scan runs, the rays of the last look and the cloud of what they hit, green while the phone is level and
      // amber while it is not; after the fit, the cloud, until the lock, so that the person sees it against the house.
      const want = scan.state === "scanning" ? `scan:${scan.n}` : w.cloud && w.phase === "place" ? "cloud" : "";
      if (want !== overlayKey) {
        overlayKey = want;
        const none = new Float32Array(0);
        if (scan.state === "scanning" && p) {
          const ov = scanOverlay(scan, [p.x, p.y, p.z]), pitch = pitchDeg(w.pose && w.pose.dir);
          drawer.setOverlay(ov.points, ov.rays, pitch === null || Math.abs(pitch) < LEVEL_DEG);
        } else drawer.setOverlay(want === "cloud" ? w.cloud : none, none);
      }
      if (rec && rec.state === "recording" && p) {
        rec.addPose({ t: time / 1000, ax: p.x, ay: p.y, az: p.z, ok: w.tracking === "ok" });
        rec.flush().catch(() => {});
      }
      const al = alignmentOf(w), h = here(w);
      drawer.draw(session.renderState.baseLayer, vp ? vp.views : [],
        al && h && w.showHouse ? { matrix: G.alignmentMatrix(al), alpha: w.opacity, ...bandOf(w, h[2]) } : null);
      if (time - lastHud > 200) { lastHud = time; hud.update(w); }
    };
    // The next frame is asked for first, so that a fault in this one cannot end the loop. A fault is kept, shown in the
    // overlay, and the next frame runs.
    const onFrame = (time, frame) => {
      if (done) return;
      session.requestAnimationFrame(onFrame);
      try { step(time, frame); } catch (e) {
        const was = w.fault;
        w = { ...w, fault: String((e && e.message) || e) };
        if (w.fault !== was) log(`fault: ${w.fault}`);
        try { hud.update(w); } catch (_e) { /* the overlay is not drawn this frame */ }
      }
    };
    session.requestAnimationFrame(onFrame);
  } catch (e) {
    cleanup();
    try { await session.end(); } catch (_e) { /* ended already */ }
    if (drawer) { try { drawer.dispose(); } catch (_e) { /* freed already */ } }
    hud.root.remove();
    return { ok: false, error: String((e && e.message) || e) };
  }
  await ended;
  cleanup();
  // A walk that is still open on the server (recording, or waiting to be saved) is closed. A saved one stays saved.
  if (rec && ["recording", "review", "error"].includes(rec.state)) await rec.discard();
  try { drawer.dispose(); } catch (_e) { /* freed already */ }
  hud.root.remove();
  return { ok: true, frames, fault: w.fault || "", saved: rec && rec.state === "saved" ? rec.saved.added : 0, depthReads: w.depthReads || 0, aligned: w.phase === "aligned", nudge: { dx: w.dx, dy: w.dy, deg: w.deg } };
}
