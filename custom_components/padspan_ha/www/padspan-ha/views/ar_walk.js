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
const GEOM = await import(`./geom.js${new URL(import.meta.url).search}`);

// ── the scan: the phone finds its own place from the walls that its depth sensor sees ──
// Each look reads a square grid of points round the middle of the camera's view, over 10 degrees each way (FIT.lookGrid). The frame rate sets the grid's count of points and the time between looks while the scan runs (RATE_LEVELS). The grid is small, so that the person aims it at a wall and away from a mirror or a window. The readings go into a voxel map, look by look (FIT.voxelsAdd), and the screen draws the voxels that several looks read. A fit of the voxels runs in the background while the scan goes on, and the house shows at its latest place, so that nothing is worked out in one piece at the end.
export const SCAN_LIVE_EVERY_MS = 3000;  // while the walls are scanned, a fit of the voxels runs about this often, in the background ...
export const SCAN_LIVE_MIN_LOOKS = 12;   // ... once the scan has this many looks
export const SCAN_KEEP_EVERY_MS = 50;    // the scan's list of samples takes a look at most this often, and at most 9 by 9 points of it: the voxel map takes every reading
export const SCAN_VIEW_EVERY_MS = 250;   // the voxels to draw and the floor's estimate are made again this often
export const SCAN_MAX_LOOKS = 1800;      // the scan's list of looks for the record holds at most this many: at this count every second one goes, and from then on every second look is left out
export const STEADY_FITS = 3;            // the place is steady when the last this many fits agree ...
export const STEADY_M = 0.25;            // ... to within this distance ...
export const STEADY_TURN_RAD = 0.07;     // ... and this turn (4 degrees), on the same floor
export const SURE_GAP = 0.005;           // the place is sure when each of those fits beats the next distinct place by at least this cost ...
export const SURE_HIDDEN_SHARE = 0.08;   // ... and a wall hides at most this share of the hits from it
export const SCAN_FAST_DEG_S = 45;      // a look while the phone turns faster than this is skipped: the depth map trails the pose
export const SCAN_MAX_MS = 600000;      // the scan goes on until the person ends it, and ends by itself after this long (10 minutes)
export const SCAN_MAX_SAMPLES = 32400;  // the scan keeps this many samples, at most 81 for each look: 400 looks. The voxel map keeps what older looks read
export const SCAN_CANCEL_RECORD_LOOKS = 20; // a cancelled scan with at least this many looks sends its record

/** What the overlay shows of a scan: {state: idle | scanning | fitting | done | failed, n, cover, verdict}. n counts every sample that the
 *  scan read. The phone's own motion is not a fault: the depth comes from it, and each sample keeps the place where the phone stood. */
export const idleScan = () => ({ state: "idle", n: 0, cover: 0, verdict: "" });

/** Add what the depth sensor gave in one look: view {projectionMatrix, orientation}, points [{u, v, depth}], the camera's place
 *  [x, y, z] now. Returns the next scan, which ends (state "fitting") only on the time limit: the person ends it. The scan's
 *  samples, its voxel map and its list of looks are its own, added to in place, so that a look copies nothing. The list of looks holds
 *  what each look read as it came, for the scan's record: the time, the camera's turn and place, the grid's count of rows, and the depth
 *  in centimetres at each point of the grid. The points are a square grid of any size, row by row, and the size can change from look
 *  to look. Every reading goes into the voxel map. The list of samples, which the floor's estimate and the ceiling's height read, takes
 *  at most 9 by 9 points of a look, and a look at most every SCAN_KEEP_EVERY_MS, so that it spans the same time at each scan frequency. */
export function scanAdd(scan, view, points, at, nowMs) {
  const start = scan.start || at, began = scan.began ?? nowMs;
  // Each sample keeps where the phone stood when it was read, less the scan's first place: the phone moves while the person scans.
  const off = [at[0] - start[0], at[1] - start[1], at[2] - start[2]];
  // The depth map is made from the camera's motion and trails the pose a little, so a look while the phone turns fast is skipped:
  // its points would land turned away from the walls that they hit. The turn rate is the angle between this look's orientation and the
  // last look's, over the time between them.
  const q = view.orientation, prev = scan.last;
  let rate = 0;
  if (prev && nowMs > prev.t) {
    const dot = Math.min(1, Math.abs(prev.q.x * q.x + prev.q.y * q.y + prev.q.z * q.z + prev.q.w * q.w));
    rate = ((2 * Math.acos(dot) * 180) / Math.PI) / ((nowMs - prev.t) / 1000);
  }
  const fast = rate > SCAN_FAST_DEG_S, t = (nowMs - began) / 1000;
  // A look gives the points of the grid, each with a depth in range, and its time in the scan.
  const fresh = fast ? [] : FIT.samplesFrom(view, points);
  for (const s of fresh) { s.off = off; s.t = t; }
  const samples = scan.samples, looks = scan.looks || [], side = Math.round(Math.sqrt(points.length)), count = (scan.count || 0) + 1;
  // The list of samples takes this look where it is due, and of a grid over 9 by 9 only an even pick of 9 by 9 points.
  const keep = !fast && nowMs - (scan.keptAt ?? -1e9) >= SCAN_KEEP_EVERY_MS;
  if (keep) {
    const kept = side > FIT.GRID_SIDE ? FIT.samplesFrom(view, pickOf(side).map((i) => points[i])) : fresh;
    for (const s of kept) { s.off = off; s.t = t; samples.push(s); }
    if (samples.length > SCAN_MAX_SAMPLES * 1.25) samples.splice(0, samples.length - SCAN_MAX_SAMPLES);
  }
  // The list of looks for the record. At SCAN_MAX_LOOKS, every second look goes and the step between kept looks doubles, so that the
  // list stays spread over the whole scan at each scan frequency.
  let lookStep = scan.lookStep || 1;
  if (!fast && count % lookStep === 0) {
    const d = new Uint16Array(points.length);
    for (let i = 0; i < points.length; i++) { const v = points[i].depth; d[i] = v > 0 ? Math.min(65535, Math.round(v * 100)) : 0; }
    looks.push({ t, q: [q.x, q.y, q.z, q.w], off, side, d });
    if (looks.length >= SCAN_MAX_LOOKS) { let k = 0; for (let i = 0; i < looks.length; i += 2) looks[k++] = looks[i]; looks.length = k; lookStep *= 2; }
  }
  const P = view.projectionMatrix, proj = [P[0], P[5], P[8], P[9]];
  const vox = scan.vox || FIT.newVoxelMap();
  if (fresh.length) FIT.voxelsAdd(vox, fresh, t, start[1]);
  // The voxels to draw and the floor's estimate are made again every SCAN_VIEW_EVERY_MS, at each scan frequency.
  const due = nowMs - (scan.viewAt ?? -1e9) >= SCAN_VIEW_EVERY_MS;
  // Stage 1 is the floor, and stage 2 the walls: the scan finds the floor's height from the downward readings, and moves on by itself when
  // the looks agree on it (FIT.floorEstimate). A floor once found stays found.
  let floor = scan.floor || null;
  if (!floor || (!floor.confident && due)) floor = FIT.floorEstimate(samples, start[1]);
  const stage = (scan.floor && scan.floor.confident) || floor.confident ? "walls" : "floor";
  // The way round that the scan saw: its bins take each look as it comes, so that no look counts the whole scan again.
  const coverBins = FIT.coverageAdd(scan.coverBins || new Array(24).fill(0), fresh), cover = FIT.coverageOf(coverBins);
  const done = nowMs - began > SCAN_MAX_MS;
  const view3d = due || !scan.view3d ? FIT.voxelPoints(vox, start) : scan.view3d;
  return { ...scan, samples, looks, lookStep, proj, vox, start, cover, coverBins, began, n: (scan.n || 0) + fresh.length, state: done ? "fitting" : "scanning", view3d, viewAt: due ? nowMs : scan.viewAt, keptAt: keep ? nowMs : scan.keptAt, last: { q: { x: q.x, y: q.y, z: q.z, w: q.w }, t: nowMs }, fast, rate, count, floor, stage };
}
// The points of a grid that the list of samples takes (FIT.gridPick), kept for each grid size.
const picks = new Map();
const pickOf = (side) => { let p = picks.get(side); if (!p) picks.set(side, (p = FIT.gridPick(side))); return p; };

// ── how many rays a look reads and how often: the frame rate sets both while the scan runs ──
// The scan starts at level RATE_START and moves one level at a time. The measure is the median time between frames over the last
// RATE_WINDOW_MS, against the best such median of the scan. A median ignores one stalled frame and the slices of a background fit. The
// level goes down when the frames stay slow for RATE_DOWN_HOLD_MS, and up when they stay good for RATE_UP_HOLD_MS. Between the two
// limits nothing changes. A level that slowed the frames is not tried again for RATE_BACKOFF_MS, and for twice as long after each
// further failure, so that the scan does not flip between two levels. The levels add points first, and the last one halves the time
// between looks. A look that comes sooner than the phone makes a new depth map reads the same map again, so the scan counts the looks
// whose depths all equal those of the look before (rateDepths), and a level whose looks repeat goes away for the scan's rest.
export const RATE_LEVELS = [
  { side: 5, everyMs: 120 }, { side: 9, everyMs: 90 }, { side: 9, everyMs: 60 }, { side: 13, everyMs: 60 },
  { side: 17, everyMs: 60 }, { side: 21, everyMs: 60 }, { side: 25, everyMs: 60 }, { side: 25, everyMs: 30 },
];
export const RATE_START = 2;             // a scan starts at this level: 9 by 9 points every second frame of a camera at 30 frames a second
export const RATE_WINDOW_MS = 1500;      // the median frame time is taken over the frames of this long ...
export const RATE_EVAL_MS = 500;         // ... and the level is judged this often
export const RATE_DOWN = 1.25;           // the frames are slow where their median time is over this many times the scan's best median ...
export const RATE_UP = 1.1;              // ... and good where it is under this many times the best
export const RATE_DOWN_HOLD_MS = 1000;   // the level goes down after the frames stay slow this long ...
export const RATE_UP_HOLD_MS = 2000;     // ... and up after they stay good this long
export const RATE_LOOK_SHARE = 0.25;     // one look's work can take this share of the best frame time: over it the level goes down, and a level whose look would take over 0.8 of it is not tried
export const RATE_BACKOFF_MS = 10000;    // a level that slowed the frames is not tried again for this long, and twice as long after each further failure ...
export const RATE_BACKOFF_MAX_MS = 80000; // ... up to this long
export const RATE_REBASE_MS = 5000;      // at the lowest level, frames that stay slow this long have another cause than the scan, and their median becomes the best
export const RATE_KEEP_CHANGES = 200;    // the record holds at most this many changes of level
export const RATE_SAME_MIN_POINTS = 20;  // two looks compare where at least this many points have a depth in both ...
export const RATE_REPEAT_LOOKS = 30;     // ... and after this many compared looks at one level ...
export const RATE_REPEAT_SHARE = 0.25;   // ... a level whose looks repeat the look before in over this share of them reads faster than the depth map changes

/** A new rate state for one scan. `max` is the highest level that the scan can take (rateMaxLevel). */
export function rateNew(max = RATE_LEVELS.length - 1) {
  return { level: Math.min(RATE_START, max), max, frames: [], span: 0, from: null, evalAt: null, median: null, best: null, look: null, slowMs: 0, goodMs: 0, fails: {}, blocked: {}, changes: [], count: 0, levelMs: RATE_LEVELS.map(() => 0),
    depths: null, spare: null, pairs: 0, repeats: 0, levelPairs: 0, levelRepeats: 0, repeated: null };
}

/** Compares the depths of one look (points [{depth}]) with those of the look before, and counts the look as a repeat where every point
 *  with a depth in both has the same depth: the phone gave no new depth map between the two. Where the looks of a level repeat, and the
 *  level below reads less often, that level and each one above it go away for the scan's rest, and the scan takes the level below. */
export function rateDepths(r, points, nowMs) {
  const n = points.length, prev = r.depths && r.depths.length === n ? r.depths : null, d = r.spare && r.spare.length === n ? r.spare : new Float32Array(n);
  let valid = 0, same = 0;
  for (let i = 0; i < n; i++) {
    // The depths are kept as 32-bit numbers, so each one is made such a number before it is compared.
    const v = points[i].depth > 0 ? Math.fround(points[i].depth) : 0;
    d[i] = v;
    if (prev && v > 0 && prev[i] > 0) { valid += 1; if (prev[i] === v) same += 1; }
  }
  r.spare = r.depths; r.depths = d;
  if (valid < RATE_SAME_MIN_POINTS) return r;
  r.pairs += 1; r.levelPairs += 1;
  if (same === valid) { r.repeats += 1; r.levelRepeats += 1; }
  if (r.level > 0 && r.levelPairs >= RATE_REPEAT_LOOKS && r.levelRepeats > RATE_REPEAT_SHARE * r.levelPairs && RATE_LEVELS[r.level - 1].everyMs > RATE_LEVELS[r.level].everyMs) {
    r.repeated = { level: r.level, every_ms: RATE_LEVELS[r.level].everyMs, looks: r.levelPairs, repeats: r.levelRepeats };
    r.max = r.level - 1;
    rateSet(r, r.max, nowMs);
  }
  return r;
}

/** The highest level whose grid is no finer than the depth map. aim: the grid's square as shares of the view (aimBox). width and height:
 *  the depth map's size in pixels. The square's side in pixels is the root of its area in pixels, whichever way the map is turned to
 *  the view. A grid of n rows has n - 1 steps, and no step is under 1 pixel. With no size given, every level can be taken. */
export function rateMaxLevel(aim, width, height) {
  if (!(width > 0 && height > 0 && aim && aim.width > 0 && aim.height > 0)) return RATE_LEVELS.length - 1;
  const px = Math.sqrt(aim.width * aim.height * width * height);
  let max = 0;
  for (let i = 0; i < RATE_LEVELS.length; i++) if (RATE_LEVELS[i].side - 1 <= px + 1) max = i;
  return max;
}

function rateSet(r, level, nowMs) {
  r.level = level; r.frames = []; r.span = 0; r.slowMs = 0; r.goodMs = 0; r.look = null; r.count += 1; r.levelPairs = 0; r.levelRepeats = 0; r.depths = null;
  if (r.changes.length < RATE_KEEP_CHANGES) r.changes.push([nowMs - (r.from ?? nowMs), level]);
}

/** Notes the work of one look in milliseconds, smoothed over about 5 looks. */
export function rateLook(r, ms) {
  if (ms >= 0) r.look = r.look === null ? ms : r.look + 0.2 * (ms - r.look);
  return r;
}

/** Notes the time since the frame before, in milliseconds, at the time nowMs, and changes the level where the rules above say so. The
 *  state is changed in place and returned. After a change of level the window of frames starts empty, so that the next verdict rests on
 *  frames of the new level alone. */
export function rateFrame(r, frameMs, nowMs) {
  if (!(frameMs > 0)) return r;
  if (r.from === null) r.from = nowMs;
  r.frames.push(frameMs); r.span += frameMs;
  while (r.frames.length > 1 && r.span - r.frames[0] >= RATE_WINDOW_MS) r.span -= r.frames.shift();
  if (r.evalAt === null) { r.evalAt = nowMs; return r; }
  if (nowMs - r.evalAt < RATE_EVAL_MS) return r;
  // A long gap between two verdicts counts as two steps at most: a page that stood still says nothing of the frames.
  const elapsed = Math.min(nowMs - r.evalAt, 2 * RATE_EVAL_MS);
  r.evalAt = nowMs;
  r.levelMs[r.level] += elapsed;
  if (r.span < 0.6 * RATE_WINDOW_MS) return r;
  const sorted = r.frames.slice().sort((a, b) => a - b);
  r.median = sorted[Math.floor(sorted.length / 2)];
  r.best = r.best === null ? r.median : Math.min(r.best, r.median);
  const heavy = r.look !== null && r.look > RATE_LOOK_SHARE * r.best;
  const slow = heavy || r.median > RATE_DOWN * r.best, good = !slow && r.median < RATE_UP * r.best;
  r.slowMs = slow ? r.slowMs + elapsed : 0;
  r.goodMs = good ? r.goodMs + elapsed : 0;
  if (r.slowMs >= RATE_DOWN_HOLD_MS) {
    if (r.level > 0) {
      const fails = (r.fails[r.level] = (r.fails[r.level] || 0) + 1);
      r.blocked[r.level] = nowMs + Math.min(RATE_BACKOFF_MAX_MS, RATE_BACKOFF_MS * 2 ** (fails - 1));
      rateSet(r, r.level - 1, nowMs);
    } else if (r.slowMs >= RATE_REBASE_MS) { r.best = r.median; r.slowMs = 0; }
  } else if (r.goodMs >= RATE_UP_HOLD_MS && r.level < r.max && nowMs >= (r.blocked[r.level + 1] || 0)) {
    const next = r.level + 1, more = RATE_LEVELS[next].side ** 2 / RATE_LEVELS[r.level].side ** 2;
    if (r.look === null || r.look * more <= 0.8 * RATE_LOOK_SHARE * r.best) rateSet(r, next, nowMs);
  }
  return r;
}

/** The rate as numbers for the log and the record: the level in use with its grid and its time between looks, the median frame time and
 *  the best one in milliseconds, the count of changes, the seconds at each level that the scan used, and each change as [seconds into
 *  the scan, level]. `depth_looks` counts the looks that were compared with the look before, `depth_repeats` those that read the same
 *  depth map again, and `repeated` is the level that went away for that, or null. */
export function rateSummary(r) {
  const r1 = (v) => (v === null ? null : Math.round(v * 10) / 10), lv = RATE_LEVELS[r.level];
  return { level: r.level, side: lv.side, every_ms: lv.everyMs, frame_median: r1(r.median), frame_best: r1(r.best), changes: r.count, depth_looks: r.pairs, depth_repeats: r.repeats, repeated: r.repeated,
    levels: RATE_LEVELS.map((l, i) => ({ level: i, side: l.side, every_ms: l.everyMs, s: r1(r.levelMs[i] / 1000) })).filter((l) => l.s > 0),
    log: r.changes.map(([ms, level]) => [r1(ms / 1000), level]) };
}

/** The square that the look's grid covers on the screen, as shares of the view's width and height: {left, top, width, height}. P is the
 *  view's projection matrix. */
export function aimBox(P, deg = FIT.GRID_DEG) {
  const half = Math.tan((deg * Math.PI) / 360), w = half * P[0], h = half * P[5];
  return { left: (1 - P[8] - w) / 2, top: (1 + P[9] - h) / 2, width: w, height: h };
}

/** What the camera draws while a scan runs: the confident voxels (FIT.voxelPoints), as x, y, z each, in the tracking frame. */
export function scanOverlay(scan) {
  return scan.view3d || new Float32Array(0);
}

export const FIT_MAX_SAMPLES = 400;     // the fit uses at most this many samples, spread over the scan: more only slow it
export const RECORD_MAX_SAMPLES = 1620; // the scan's record holds at most about this many samples (20 looks), in whole looks spread over the scan ...
export const RECORD_MAX_LOOKS = 900;    // ... and at most this many looks as they were read, spread over the scan ...
export const RECORD_LOOKS_BYTES = 620000; // ... and fewer where their text would be longer than this, so that it stays under the server's size limit
export const RECORD_MAX_BYTES = 900000; // the server takes a record of 1,000,000 characters at most (ws_walk.SCAN_MAX_BYTES)

/** How many looks the record takes: at most `max`, and at most as many as fit in `bytes` characters at the looks' mean length. A look's
 *  text is about 70 characters and 2 more for each point of its grid. */
export function recordLookCount(looks, max = RECORD_MAX_LOOKS, bytes = RECORD_LOOKS_BYTES) {
  if (!looks.length) return 0;
  let chars = 0;
  for (const l of looks) chars += 70 + 2 * l.d.length;
  return Math.max(1, Math.min(looks.length, max, Math.floor(bytes / (chars / looks.length))));
}

/** At most about `max` samples, in whole looks: the looks are an even pick, and each keeps all its points, so that a replay still has the
 *  points of one look together (the floor and the carving need them). Samples with no time are an even pick of the samples. */
export function thinLooks(samples, max) {
  if (samples.length <= max) return samples;
  if (!samples.every((s) => typeof s.t === "number")) return thinSamples(samples, max);
  const looks = [];
  for (const s of samples) { const last = looks[looks.length - 1]; if (last && last[0].t === s.t) last.push(s); else looks.push([s]); }
  const per = samples.length / looks.length, keep = Math.max(1, Math.floor(max / per));
  return looks.length <= keep ? samples : Array.from({ length: keep }, (_, i) => looks[Math.floor((i * looks.length) / keep)]).flat();
}

/** The samples that the fit uses: all of them up to FIT_MAX_SAMPLES, and above that an even pick of them. */
export function thinSamples(samples, max = FIT_MAX_SAMPLES) {
  if (samples.length <= max) return samples;
  const out = [];
  for (let i = 0; i < max; i++) out.push(samples[Math.floor((i * samples.length) / max)]);
  return out;
}

/** Whether the place is steady: the last STEADY_FITS fits of a scan (each {x, y, turn, floorId}, all of the scan's first place, so they
 *  compare) lie within STEADY_M of one another and STEADY_TURN_RAD of turn, on one floor. A place that moves from fit to fit as the scan
 *  goes on is not yet decided by the walls in view, and the scan goes on. Returns {steady, fits, spread, turnSpread}. */
export function fitStability(fits) {
  const last = (fits || []).slice(-STEADY_FITS);
  if (last.length < STEADY_FITS) return { steady: false, fits: (fits || []).length, spread: null, turnSpread: null };
  let spread = 0, turnSpread = 0;
  for (const a of last) for (const b of last) {
    spread = Math.max(spread, Math.hypot(a.x - b.x, a.y - b.y));
    const d = Math.abs((((a.turn - b.turn) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
    turnSpread = Math.max(turnSpread, d);
  }
  const floors = new Set(last.map((f) => f.floorId));
  const steady = floors.size === 1 && spread <= STEADY_M && turnSpread <= STEADY_TURN_RAD;
  // The model lies on what the scan read with great confidence where the place is steady from fit to fit, and each of those fits has a
  // margin over the next distinct place, and few points that a wall hides.
  const sure = steady && last.every((f) => f.gap >= SURE_GAP && f.hiddenShare <= SURE_HIDDEN_SHARE);
  return { steady, sure, fits: fits.length, spread, turnSpread };
}

/** The floor's height in the tracking frame for a scan: the floor that the scan found with confidence (FIT.floorEstimate), else the
 *  session's own (height 0 with local-floor), else the phone's height less a hand's height. */
export function floorLevel(w, scan) {
  if (scan && scan.floor && scan.floor.confident) return scan.floor.y;
  return w.floorKnown || !scan || !scan.start ? 0 : scan.start[1] - PHONE_FALLBACK_M;
}
/** The phone's height over the floor at the scan's first place. */
export const cameraHeight = (w, scan) => (scan && scan.start ? scan.start[1] - floorLevel(w, scan) : PHONE_FALLBACK_M);

export const ESTIMATE_PRIOR_PER_M2 = 0.0002;  // PadSpan's own estimate of the phone is only a weak price for distance: its error is metres, and a fit that is better by more than this price at 5 m wins
export const ROOM_MARGIN_M = 0.3;               // a phone can stand in a doorway or against a wall of its room, so a place within this of the outline counts as inside it
const MARGIN_STEPS = [[0, 0], [ROOM_MARGIN_M, 0], [-ROOM_MARGIN_M, 0], [0, ROOM_MARGIN_M], [0, -ROOM_MARGIN_M]];

export const CEILING_WEIGHT = 0.05;     // the price of a metre squared between the ceiling's measured height and the house's, in the wall cost's units
export const HEIGHT_CAP_M = 0.5;        // a ceiling gap over this counts as this: a lamp or a beam is no ceiling

/** How far the ceiling that the depth sensor read lies from the house's ceiling over the fitted place, in metres, or null. The sensor's
 *  ceiling is the median height over the floor of the readings that look up by more than about 17 degrees and lie over 1.9 m high, from
 *  at least 5 readings. The house's ceiling is the first surface above the fitted camera place (the floor's base plus the phone's height). */
export function ceilingGap(w, floorBase, fit, scan, camH) {
  const heights = [];
  for (const sm of scan.samples || []) {
    if (!(sm.dir[1] > 0.3)) continue;
    const h = camH + (sm.off ? sm.off[1] : 0) + sm.dir[1] * (sm.depth / sm.scale);
    if (h > 1.9) heights.push(h);
  }
  if (heights.length < 5 || !w.house || !w.house.pos) return null;
  heights.sort((a, b) => a - b);
  const above = rayHitTriangles([fit.x, fit.y, floorBase + camH], [0, 0, 1], w.house.pos);
  return above === null ? null : Math.abs(heights[Math.floor(heights.length / 2)] - (camH + above));
}

/** The rooms to choose from: [{floorId, rooms: [name, ...]}], the floors lowest first and the names in each floor's order. */
export function roomChoices(w) {
  return (w.floors || []).map((f) => ({ floorId: f.id, rooms: Object.entries(w.rooms || {}).filter(([, g]) => isPoly(g) && g.floor_id === f.id).map(([name]) => name) })).filter((f) => f.rooms.length);
}

// The walls of the house at one height, with their distance grid and range index, for each floor and phone height: made once and kept, so
// that no fit of the scan cuts the whole house again (which takes a long time on a house of many triangles, and would stall the frames).
const geometryCache = new WeakMap();
export function wallGeometry(w, base, camH) {
  const q = Math.round(camH / 0.02) * 0.02, key = `${base}|${q.toFixed(2)}`;
  let per = geometryCache.get(w.house.pos);
  if (!per) geometryCache.set(w.house.pos, (per = new Map()));
  let g = per.get(key);
  if (!g) {
    const segs = FIT.wallSegments(w.house.pos, base + q);
    g = { segs, df: segs.length ? FIT.distanceGrid(segs, 0.05, 1.0) : null, index: segs.length ? FIT.buildIndex(segs) : null };
    per.set(key, g);
  }
  return g;
}

/** The fit of a finished scan for the walk w, or null: the place and the turn at which the depth points lie on the house's walls. The
 *  person places nothing and turns nothing. If the person chose a room (w.room), the phone is in that room, and only it is searched.
 *  Otherwise each floor of the house is tried, at the camera's height over its base, and the whole of each floor's rooms is searched. A
 *  place outside every room of its floor is no candidate. Where the depth readings are too few, the session's detected planes are used on
 *  the walk's floor. It is written as steps with pause points: a driver that waits at them keeps the page's frames running during the math. */
export function* scanFitSteps(w, scan, planes = null) {
  if (!w.house || !w.house.pos) return null;
  const camH = cameraHeight(w, scan);
  const chosen = w.room && isPoly(w.rooms[w.room]) ? w.rooms[w.room] : null;
  const floors = (w.floors && w.floors.length ? w.floors : [{ id: w.floorId, base: typeof w.elev[w.floorId] === "number" ? w.elev[w.floorId] : 0 }]).filter((f) => !chosen || f.id === chosen.floor_id);
  const samples = scan.samples;
  // The wall hits come from the scan's voxel map, a cell for each place that stands, so that the fit has nothing to prepare. The wall
  // band counts from the floor that the scan found, so that a reading of the ceiling is no wall hit.
  const hits = scan.vox ? FIT.voxelHits(scan.vox, floorLevel(w, scan)) : undefined;
  // The free space that the rays crossed: the house must lie where none of its walls stands in it.
  const free = scan.vox ? FIT.voxelFree(scan.vox, floorLevel(w, scan)) : null;
  const outlinesOf = (f) => (chosen ? [chosen.points_m] : Object.values(w.rooms || {}).filter((g) => isPoly(g) && g.floor_id === f.id).map((g) => g.points_m));
  const insideOf = (outlines) => (x, y) => outlines.some((P) => MARGIN_STEPS.some(([dx, dy]) => GEOM.inPoly(x + dx, y + dy, P)));
  let best = null;
  for (const f of floors) {
    const geo = wallGeometry(w, typeof f.base === "number" ? f.base : 0, camH), segs = geo.segs, outlines = outlinesOf(f);
    // A pause point after the walls of a floor are made, which is one piece of work the first time, so that the search starts in a new slice.
    yield;
    if (!segs.length || !outlines.length) continue;
    const b = FIT.boxOf(outlines.flat(2)), box = [b[0] - ROOM_MARGIN_M, b[1] - ROOM_MARGIN_M, b[2] + ROOM_MARGIN_M, b[3] + ROOM_MARGIN_M];
    // PadSpan's estimate prices the distance only where the person chose no room.
    const est = !chosen && w.estimate && w.estimate.floorId === f.id ? [w.estimate.x, w.estimate.y] : null;
    const byDepth = yield* FIT.fitPoseSteps(segs, samples, { center: est || [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], box, inside: insideOf(outlines), hits, free, df: geo.df, index: geo.index, consensus: true, prior: est ? ESTIMATE_PRIOR_PER_M2 : 0, coarse: 0.5, camH, ceilH: BAND_ABOVE_M });
    if (!byDepth) continue;
    // The ceiling that the sensor read tells the floors apart: its height over the phone's floor against the house's ceiling over the fit.
    const zBase = typeof f.base === "number" ? f.base : 0, gap = ceilingGap(w, zBase, byDepth, scan, camH);
    const total = byDepth.cost + (gap === null ? 0 : CEILING_WEIGHT * Math.min(gap, HEIGHT_CAP_M) ** 2);
    if (!best || total < best.total) best = { ...byDepth, method: "depth", floorId: f.id, ceilingGap: gap, total };
  }
  if (best) { const { total, ...fit } = best; return fit; }
  // Too few depth readings: the session's detected planes are the walls, on the walk's floor.
  if (planes && planes.length && scan.start) {
    const f = floors.find((g) => g.id === w.floorId) || floors[0];
    if (!f) return null;
    const segs = wallGeometry(w, typeof f.base === "number" ? f.base : 0, camH).segs, outlines = outlinesOf(f);
    if (!segs.length || !outlines.length) return null;
    const b = FIT.boxOf(outlines.flat(2)), rel = planes.map((p) => ({ ...p, a: [p.a[0] - scan.start[0], p.a[1] - scan.start[2]], b: [p.b[0] - scan.start[0], p.b[1] - scan.start[2]] }));
    const byPlanes = yield* FIT.fitPlanesSteps(segs, rel, { center: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], radius: Math.max(b[2] - b[0], b[3] - b[1]) / 2 + ROOM_MARGIN_M, prior: 0 });
    if (byPlanes) return { ...byPlanes, method: "planes", planes: planes.length, floorId: f.id };
  }
  return null;
}
export const scanFit = (w, scan, planes = null) => FIT.drain(scanFitSteps(w, scan, planes));
/** scanFit that waits between slices of work, so that the camera's frames go on during the math. */
export const scanFitAsync = (w, scan, planes, pause) => FIT.drainAsync(scanFitSteps(w, scan, planes), pause);

/** The walk after a scan's fit: the alignment is locked at once, from the pose that the scan was made at, and the scan is done with its
 *  verdict, or failed where there is no fit. The fit gives the place on the plan of the camera at the scan's start (scan.start, in the
 *  tracking frame) and the turn of the camera's frame onto the plan. That is the whole alignment, so it holds whatever the phone does
 *  after the scan, and no later pose can lose the place or the angle. */
export function scanApply(w, scan, fit) {
  const failed = { ...w, scan: { ...idleScan(), state: "failed", n: scan.n, cover: scan.cover } };
  const made = alignmentFromFit(w, scan, fit);
  if (!made) return failed;
  // The best fit is always used: the walk never refuses a place for want of a good enough match. The house shows from now on, so that
  // the person can see how it lies on the real walls.
  return { ...w, floorId: made.floorId, phase: "aligned", locked: made.al, liveAlign: null, dx: 0, dy: 0, deg: 0, error: "", showHouse: true, panel: "plan",
    scan: { state: "done", n: scan.n, cover: scan.cover, verdict: FIT.verdictOf(fit), inliers: fit.inliers, total: fit.n } };
}

/** The alignment that a fit gives, with its floor, or null: the fit says on which floor the walls fit best, and where the scan's first
 *  place lies on the plan, with the turn of the tracking frame onto the plan. Two pins make it, 1.5 m apart along the tracking frame's x. */
export function alignmentFromFit(w, scan, fit) {
  if (!fit || !scan.start) return null;
  const floorId = fit.floorId || w.floorId, zBase = typeof w.elev[floorId] === "number" ? w.elev[floorId] : 0;
  const c = Math.cos(fit.turn), s = Math.sin(fit.turn), L = 1.5, sx = scan.start[0], sz = scan.start[2];
  try { return { al: G.alignFromPins([sx, sz], [fit.x, fit.y], [sx + L, sz], [fit.x + L * c, fit.y + L * s], zBase, floorLevel(w, scan)), floorId }; } catch (_e) { return null; }
}

/** The walk while a scan runs: the house is placed at the latest fit, so that the person sees it settle, and the placement is made in
 *  the background as each fit arrives. At the end the last fit becomes the locked alignment (scanApply) with no more work. */
export function scanLive(w, scan, fit) {
  const made = alignmentFromFit(w, scan, fit);
  return made ? { ...w, liveAlign: made.al, floorId: made.floorId, showHouse: true } : w;
}

/** The record of one scan for the server, so that a real scan can be replayed offline: what the fit read (the depth samples with the
 *  phone's offset, the planes, the walls of the house at the camera's height, the guess) and what it gave. Numbers are rounded. */
export function scanRecord(w, scan, fit, planes, share = 1) {
  const r4 = (v) => Math.round(v * 10000) / 10000, r3 = (v) => Math.round(v * 1000) / 1000;
  // Each background fit: its place, its turn, its margin, the share of its hits that a wall hides, and where the session gave them, the
  // count of its hits, its time in the scan and how long it took.
  const liveFit = (f) => ({ x: r3(f.x), y: r3(f.y), turn: r4(f.turn), floor: f.floorId, gap: Number.isFinite(f.gap) ? r4(f.gap) : null, hidden_share: r3(f.hiddenShare), ...(f.n === undefined ? {} : { n: f.n, t: r3(f.t), ms: f.ms }) });
  const zBase = typeof w.elev[w.floorId] === "number" ? w.elev[w.floorId] : 0;
  const camH = cameraHeight(w, scan), found = scan.floor || null;
  // The walls come from the cache that the fits filled, so that the record cuts the house again only where no fit did.
  const segs = w.house && w.house.pos ? Array.from(wallGeometry(w, zBase, camH).segs, r3) : [];
  const all = scan.looks || [], recLooks = FIT.evenPick(all, recordLookCount(all, Math.round(RECORD_MAX_LOOKS * share), RECORD_LOOKS_BYTES * share));
  return {
    version: 3, floor: w.floorId, floor_known: !!w.floorKnown, floor_base: zBase, cam_h: r3(camH), floor_found: found ? { y: found.y === null ? null : r3(found.y), height: found.height === null ? null : r3(found.height), looks: found.looks, spread: found.spread === null ? null : r4(found.spread), extent: r3(found.extent), confident: !!found.confident } : null, estimate: w.estimate ? [r3(w.estimate.x), r3(w.estimate.y), w.estimate.floorId] : null, room: w.room || "",
    start: (scan.start || []).map(r4), cover: r3(scan.cover || 0),
    samples: thinLooks(scan.samples || [], Math.round(RECORD_MAX_SAMPLES * share)).map((s) => [...s.dir.map(r4), r4(s.scale), r4(s.depth), ...(s.off || [0, 0, 0]).map(r4), r3(s.t || 0)]),
    // The looks as they were read, so that a replay can build the voxel map again: the grid's angle and its largest count of rows, the
    // projection's four values that place it (P[0], P[5], P[8], P[9]), and for each look its time, the camera's turn (x, y, z, w), the
    // camera's place less the scan's first place, its grid's count of rows, and the depth at each point of the grid, row by row from the
    // top left, as text (FIT.depthsCode). A depth of 0 is no reading. FIT.recordLook reads a look back.
    grid: { deg: FIT.GRID_DEG, side: recLooks.reduce((m, l) => Math.max(m, l.side), 0) || FIT.GRID_SIDE }, proj: (scan.proj || []).map(r4),
    looks: recLooks.map((l) => [r3(l.t), ...l.q.map(r4), ...l.off.map(r3), l.side, FIT.depthsCode(l.d)]),
    // The wall hits that the fit used, from the voxel map of the whole scan (x, z, ray x, ray z, camera x, camera z, each less the
    // scan's first place), the map's size, and each fit that ran while the scan went on.
    hits: scan.vox ? FIT.voxelHits(scan.vox, floorLevel(w, scan)).map((h) => h.slice(0, 6).map(r3)) : [],
    voxels: scan.vox ? { count: scan.vox.vox.size, read: scan.vox.read.length, looks: scan.vox.looks, size_m: FIT.VOXEL_M } : null,
    // How the scan ended (done, cancelled or time), and what it cost on the phone (perfSummary).
    ended: scan.ended || "done", perf: scan.perf || null,
    live_fits: (scan.fits || []).map(liveFit),
    planes: (planes || []).map((p) => ({ a: p.a.map(r4), b: p.b.map(r4), len: r4(p.len), angle: r4(p.angle), y0: r4(p.y0), y1: r4(p.y1) })),
    segs,
    fit: fit ? { x: r4(fit.x), y: r4(fit.y), turn: r4(fit.turn), cost: r4(fit.cost), inliers: fit.inliers, n: fit.n, gap: Number.isFinite(fit.gap) ? r4(fit.gap) : null, method: fit.method, planes: fit.planes || 0, hidden: fit.hidden || 0, blocked: fit.blocked || 0, free: fit.free || 0 } : null,
  };
}

// ── what a scan costs on the phone ──
// The scan keeps the time that each look took (the depth reads, the voxel map and the drawing's data), the time between frames, and the
// page's memory where the browser gives it, so that the record says whether the phone can carry more rays or more voxels.
export const PERF_KEEP = 600;            // the newest this many looks and frames give the median and the 95th percentile
export const PERF_SLOW_FRAME_MS = 50;    // a frame that comes later than this after the one before is a slow frame

export function perfNew() { return { look: [], frame: [], looks: 0, frames: 0, slow: 0, lookMax: 0, frameMax: 0, heap: null }; }

/** Adds one time in milliseconds: kind "look" for the work of one look, "frame" for the time since the frame before. */
export function perfAdd(perf, kind, ms) {
  if (!(ms >= 0)) return perf;
  const a = perf[kind];
  a.push(ms);
  if (a.length > PERF_KEEP) a.shift();
  if (kind === "look") { perf.looks += 1; perf.lookMax = Math.max(perf.lookMax, ms); } else { perf.frames += 1; perf.frameMax = Math.max(perf.frameMax, ms); if (ms > PERF_SLOW_FRAME_MS) perf.slow += 1; }
  return perf;
}

/** Notes the page's memory in use, in bytes: the first value, the largest and the last are kept. A browser that gives none adds nothing. */
export function perfHeap(perf, bytes) {
  if (!(bytes > 0)) return perf;
  const mb = bytes / 1048576;
  perf.heap = perf.heap ? { start: perf.heap.start, max: Math.max(perf.heap.max, mb), end: mb } : { start: mb, max: mb, end: mb };
  return perf;
}

/** The cost as numbers for the log and the record: for looks and frames the count, the median, the 95th percentile and the largest, in
 *  milliseconds, the count of slow frames, and the memory in megabytes, or null where nothing was measured. With a rate state, `rate`
 *  holds what the frame rate made of the grid and the time between looks (rateSummary). */
export function perfSummary(perf, rate = null) {
  const r1 = (v) => Math.round(v * 10) / 10;
  const of = (a, n, max) => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return { n, median: r1(s[Math.floor(s.length / 2)]), p95: r1(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]), max: r1(max) }; };
  return { look_ms: of(perf.look, perf.looks, perf.lookMax), frame_ms: of(perf.frame, perf.frames, perf.frameMax), slow_frames: perf.slow,
    heap_mb: perf.heap ? { start: r1(perf.heap.start), max: r1(perf.heap.max), end: r1(perf.heap.end) } : null, ...(rate ? { rate: rateSummary(rate) } : {}) };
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

/** The start of a walk on a model ({room_geometry_m, floor_elevations}). floorKnown: the session's reference space is
 *  `local-floor`, so the floor is at height 0 of the camera's frame. estimate: where PadSpan puts the phone now,
 *  {x_m, y_m, floor_id}, or null. The person places nothing: the scan finds the place, and the person may choose the room that the
 *  phone is in (`room`), which narrows the search. phase: place (before the scan, the house is hidden) or aligned (the alignment is
 *  kept, and the nudge moves it). */
export function newWalk(model, floorKnown = true, estimate = null) {
  const rooms = (model && model.room_geometry_m) || {}, elev = (model && model.floor_elevations) || {};
  const floors = floorsOf(rooms, elev);
  const start = floors.find((f) => f.base === 0) || floors[0];
  const est = estimate && Number.isFinite(estimate.x_m) && Number.isFinite(estimate.y_m) ? estimate : null;
  const onFloor = est && floors.some((f) => f.id === est.floor_id) ? est.floor_id : "";
  const floorId = onFloor || (start ? start.id : "");
  return { rooms, elev, floors, floorId, floorKnown, phase: "place", room: "",
    estimate: est && onFloor ? { x: est.x_m, y: est.y_m, floorId: est.floor_id } : null,
    locked: null, dx: 0, dy: 0, deg: 0, pose: null, tracking: "none", opacity: 0.85, step: "fine",
    panel: "none", error: "", house: null, showHouse: false, debug: false };
}

/** The room that the person says the phone is in, or "" for any room. The walk goes to the room's floor. */
export function setRoom(w, name) {
  const g = name ? w.rooms[name] : null;
  if (name && !isPoly(g)) return w;
  return { ...w, room: name || "", floorId: g && w.floors.some((f) => f.id === g.floor_id) ? g.floor_id : w.floorId };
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

/** The alignment to draw with: the kept one with the nudge, else the live one that a scan's latest fit gave, or null before any fit. */
export function alignmentOf(w) {
  return w.phase === "aligned" && w.locked ? G.nudged(w.locked, w.dx, w.dy, w.deg) : w.liveAlign || null;
}

/** A nudge: left, right, up, down (on the plan) or cw, ccw (a turn). It moves the kept alignment: the phone's place on the plan moves,
 *  so the house moves the other way on screen. */
export function nudgeBy(w, dir) {
  const s = NUDGE_STEPS[w.step];
  const d = { left: [-s.m, 0, 0], right: [s.m, 0, 0], up: [0, -s.m, 0], down: [0, s.m, 0], cw: [0, 0, s.deg], ccw: [0, 0, -s.deg] }[dir];
  if (!d || w.phase !== "aligned") return w;
  return { ...w, dx: w.dx + d[0], dy: w.dy + d[1], deg: w.deg + d[2] };
}

/** Back to the start of the walk, to scan again: the kept alignment goes, and the house is hidden until the next scan. */
export function placeAgain(w) {
  return { ...w, phase: "place", locked: null, liveAlign: null, dx: 0, dy: 0, deg: 0, error: "", scan: idleScan() };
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
  return "place";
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

// ── the plan ──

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

/** The plan as svg text: the floor's outlines and the camera with its heading. */
export function planSvg(w) {
  const v = planView(w.rooms, w.floorId);
  if (!v) return "";
  const parts = [];
  for (const [room, g] of Object.entries(w.rooms)) {
    if (!isPoly(g) || g.floor_id !== w.floorId) continue;
    const d = g.points_m.map(([x, y], i) => `${i ? "L" : "M"}${toPx(v, x, y).map((n) => n.toFixed(1)).join(" ")}`).join("") + "Z";
    parts.push(`<path d="${d}" fill="rgba(82,183,136,.18)" stroke="${MINT}" stroke-width="1"><title>${esc(room)}</title></path>`);
  }
  // The camera: a dot and an arrow along the heading, blue.
  const person = (px, py, d, color) => {
    const [x, y] = toPx(v, px, py);
    if (d) parts.push(`<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + d[0] * 24).toFixed(1)}" y2="${(y + d[1] * 24).toFixed(1)}" stroke="${color}" stroke-width="4"/>`);
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="${color}" stroke="#fff"/>`);
  };
  const h = here(w);
  if (h) person(h[0], h[1], headingOnPlan(w), BLUE);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PLAN_W} ${PLAN_H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">${parts.join("")}</svg>`;
}

// ── the overlay ──

const STAGE_TEXT = {
  wait_tracking: () => t("Wait for the camera to track the phone. Move the phone slowly."),
  lost: () => t("The camera lost track. Move the phone slowly until it finds the room again."),
  place: () => t("Choose the room that you stand in, if you know it. Then press Find my place, and turn slowly on the spot, all the way round."),
  aligned: () => t("The house is locked. A wall of the house that lies off the real wall shows the error. Nudge the house until they fit."),
};
const TRACK_TEXT = {
  none: () => t("No tracking yet"), ok: () => t("Tracking"), emulated: () => t("Tracking (estimated)"), lost: () => t("Tracking lost"),
};

const BTN = "padding:10px 12px;font-size:15px;border-radius:8px;border:1px solid rgba(255,255,255,.5);background:rgba(20,30,40,.75);color:#fff;touch-action:manipulation";

/** The overlay as DOM, with the walk's handler: h = {onAction(name, arg)}. {root, update(w)}. doc is a document. */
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
  const btnAgain = button(t("Place again"), () => h.onAction("again"), ";border-color:" + GREEN);
  bar.appendChild(btnAgain);
  bar.appendChild(button(t("Exit AR"), () => h.onAction("exit"), ";border-color:rgb(248,113,113)"));
  const btnDebug = button(t("Details"), () => h.onAction("debug"), ";padding:10px 8px;font-size:12px;opacity:.7");
  bar.appendChild(btnDebug);
  // The scan: the phone finds its place from the walls that its depth sensor sees while the person turns on the spot.
  const scanText = mk("div", "font-size:13px;margin-top:6px;line-height:1.4", "");
  const scanBar = mk("div", "display:flex;gap:6px;margin-top:6px");
  const bScan = button(t("Find my place"), () => h.onAction("scan"), ";border-color:" + AMBER);
  const bScanDone = button(t("Done"), () => h.onAction("scanDone"), ";border-color:" + GREEN);
  const bScanCancel = button(t("Cancel"), () => h.onAction("scanCancel"));
  // The room that the phone is in, if the person knows it: the fit then searches only that room. The first choice is any room.
  const roomSel = mk("select", BTN + ";min-width:0;flex:1");
  roomSel.addEventListener("change", () => h.onAction("room", roomSel.value));
  scanBar.appendChild(roomSel); scanBar.appendChild(bScan); scanBar.appendChild(bScanDone); scanBar.appendChild(bScanCancel);
  top.appendChild(status); top.appendChild(track); top.appendChild(ahead); top.appendChild(fault); top.appendChild(scanText); top.appendChild(scanBar); top.appendChild(recText); top.appendChild(recBar); top.appendChild(logBox); top.appendChild(bar);

  const bottom = mk("div", "");
  const planBox = mk("div", solid + "margin-bottom:8px");
  const floors = mk("div", "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px");
  const planArea = mk("div", `height:${PLAN_H}px;max-height:38vh;touch-action:manipulation`);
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
  // The square that the look's grid covers, shown while a scan runs, so that the person aims it.
  const aim = mk("div", "position:absolute;box-sizing:border-box;border:2px solid rgba(255,255,255,.85);border-radius:4px;pointer-events:none;display:none");
  root.appendChild(top); root.appendChild(aim); root.appendChild(bottom);
  let aimSet = false;
  const setAim = (box) => {
    aimSet = !!box;
    if (!box) return;
    const pc = (v) => `${(v * 100).toFixed(2)}%`;
    aim.style.left = pc(box.left); aim.style.top = pc(box.top); aim.style.width = pc(box.width); aim.style.height = pc(box.height);
  };

  let floorKey = "";
  const update = (w) => {
    const stage = stageOf(w);
    status.textContent = STAGE_TEXT[stage]();
    const hr = here(w);
    track.textContent = TRACK_TEXT[w.tracking]() + (hr ? "  ·  " + t("x {x} m, y {y} m, height {z} m", { x: hr[0].toFixed(2), y: hr[1].toFixed(2), z: hr[2].toFixed(2) }) : "");
    // Only what matters for the step shows. The frame rate, the log and the wall ahead are details, shown when the person asks.
    if (w.debug) track.textContent += "  ·  " + t("{n} Hz", { n: (w.hz || 0).toFixed(0) });
    // With the details on, a running scan shows what it costs: the work of one look, the time between frames, and the page's memory.
    const cost = w.debug && w.scan && w.scan.state === "scanning" ? w.perf : null;
    if (cost && cost.look_ms && cost.frame_ms) track.textContent += "  ·  " + t("look {l} ms, frame {f} ms, memory {m} MB", { l: cost.look_ms.median, f: cost.frame_ms.median, m: cost.heap_mb ? cost.heap_mb.end.toFixed(0) : "?" });
    // The grid and the time between looks that the frame rate gives the scan now.
    if (cost && cost.rate) track.textContent += "  ·  " + t("{n} rays every {e} ms", { n: cost.rate.side * cost.rate.side, e: cost.rate.every_ms });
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
    aim.style.display = sc.state === "scanning" && aimSet ? "" : "none";
    // The depth comes from the camera's motion, so the person moves the phone slowly: sideways steps and a gentle turn give it parallax. A
    // fast turn gives no valid depth, and its readings are skipped. A mirror or a window gives the depth of what it reflects, so the
    // person keeps the square off it.
    // Two stages, and the scan moves from the first to the second by itself: the floor, and then the walls.
    scanText.textContent = sc.state === "scanning" ? (sc.stage === "walls"
      ? t("Floor found: the phone is {h} m above it. Now the walls: aim the square at them and move the phone slowly, sideways or in a gentle turn, and tilt it up to the ceiling once. Keep the square off mirrors, windows and shiny surfaces: the depth reads what they reflect.", { h: sc.floorHeight === null || sc.floorHeight === undefined ? "?" : sc.floorHeight.toFixed(2) })
        + " " + (sc.sure ? t("The place is sure: the walls fit it.") : sc.steady ? t("The place holds, but the match is weak: keep scanning slowly.") : sc.liveFits >= 2 ? t("The place still changes: keep scanning slowly.") : t("Working out the place as you scan…"))
        + " " + t("The scan goes on, and the fit improves as you move through the house. Press Done when the house lies on the real walls.")
      : t("Scanning: {n} samples. First the floor: tilt the phone down so that the square is on the floor, and move it slowly sideways.", { n: sc.n }))
      + (sc.fast ? " " + t("The phone moves too fast: those readings are skipped.") : "")
      : sc.state === "fitting" ? t("Working out the place…")
        : sc.state === "failed" ? t("The scan found no place. Try again from the middle of a room.")
          : sc.state === "done" ? (sc.verdict === "unsure" ? t("The phone is placed and locked at the most likely place, but another place fits about as well. Check the house against the real walls. If it does not lie on them, press Place again.")
            : t("The phone is placed and locked at the most likely place. Check that the house lies on the real walls. If it does not, press Place again."))
            : "";
    const rec = w.rec || null, rs = rec ? rec.state : "";
    btnAgain.style.display = w.phase === "aligned" ? "" : "none";
    btnAgain.disabled = rs === "recording";
    // The room list is made again only when the rooms or the choice change. Its first choice is any room.
    const roomKey = JSON.stringify(roomChoices(w)) + "#" + w.room;
    if (roomKey !== roomSel.__key) {
      roomSel.__key = roomKey;
      roomSel.textContent = "";
      const option = (value, label, parent) => { const o = mk("option", "", label); o.value = value; (parent || roomSel).appendChild(o); return o; };
      option("", t("Any room: search the whole house"));
      for (const f of roomChoices(w)) {
        const group = mk("optgroup", "");
        group.label = f.floorId;
        for (const name of f.rooms) option(name, name, group);
        roomSel.appendChild(group);
      }
      roomSel.value = w.room;
    }
    roomSel.style.display = sc.state === "scanning" || sc.state === "fitting" ? "none" : "";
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
                : w.phase === "aligned" ? t("Walk through the house to record it, then press Stop.") : t("Find your place, then record.");
    }
    planBox.style.display = w.panel === "plan" ? "block" : "none";
    nudgeBox.style.display = w.panel === "nudge" ? "block" : "none";
    nudged.textContent = t("Shift {dx} m, {dy} m, turn {deg}°", { dx: w.dx.toFixed(1), dy: w.dy.toFixed(1), deg: w.deg.toFixed(0) });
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
  return { root, update, setAim };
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

// A voxel is drawn as a square of its own size at its distance: uSize is the square's side in pixels at 1 m, and the clip w is the
// distance along the view. So the voxels look like blocks on one grid, small far away and large close by.
const VERT_DOTS = "attribute vec3 aPos; uniform mat4 uProj; uniform mat4 uView; uniform float uSize; void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); gl_PointSize = clamp(uSize / max(gl_Position.w, 0.05), 3.0, 96.0); }";
const FRAG_DOTS = "precision mediump float; uniform vec4 uColor; void main() { gl_FragColor = vec4(uColor.rgb * uColor.a, uColor.a); }";
const VOXEL_COLOR = [0.35, 1.0, 0.5, 0.6];   // a confident voxel is green, and lets the camera show through
const VOXEL_FILL = 0.8;   // a voxel's square covers this share of its side, so that the grid shows between the blocks

/** The house as WebGL draws it, and the points that the scan's rays hit over it. setHouse takes the triangles of live_aboard_export.js (positions in
 *  the house's metres, a colour for each corner) once. draw(layer, views, look) clears the layer to nothing, so that the camera shows,
 *  draws the house through look = {matrix (the alignment, alignmentMatrix), alpha, zmin, zmax} where look is not null, and then the
 *  overlay. A first pass of the house writes only depth and a second blends the colour where the depth is equal, so one surface shows,
 *  the nearest, at the alpha. The colours are premultiplied by the alpha. setOverlay takes the scan's confident voxels, in the
 *  tracking frame, and draws each as a square of its size, with or without the house. No ray is drawn. */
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
  const bufs = { pos: gl.createBuffer(), col: gl.createBuffer(), voxels: gl.createBuffer() };
  let vertices = 0, overlay = 0;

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
      // A length of 1 m at a distance of 1 m covers P[5] / 2 of the view's height.
      gl.uniform1f(dl.size, FIT.VOXEL_M * VOXEL_FILL * view.projectionMatrix[5] * vp.height * 0.5);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.voxels); gl.vertexAttribPointer(dl.pos, 3, gl.FLOAT, false, 0, 0);
      gl.uniform4f(dl.color, ...VOXEL_COLOR);
      gl.drawArrays(gl.POINTS, 0, overlay);
    }
  };
  return {
    setHouse(pos, col) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.pos); gl.bufferData(gl.ARRAY_BUFFER, pos, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.col); gl.bufferData(gl.ARRAY_BUFFER, col, gl.STATIC_DRAW);
      vertices = Math.floor(pos.length / 3);
    },
    /** The scan's confident voxels (x, y, z each, in the tracking frame), drawn as green squares of the voxel's size. An empty array draws
     *  nothing. */
    setOverlay(voxels) {
      gl.bindBuffer(gl.ARRAY_BUFFER, bufs.voxels); gl.bufferData(gl.ARRAY_BUFFER, voxels, gl.DYNAMIC_DRAW);
      overlay = Math.floor(voxels.length / 3);
    },
    draw(layer, views, look) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (look && vertices) drawHouse(layer, views, look);
      if (overlay) drawOverlay(layer, views);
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
    else if (name === "again") w = placeAgain(w);
    else if (name === "room") w = setRoom(w, arg);
    else if (name === "nudge") w = nudgeBy(w, arg);
    else if (name === "step") w = setStep(w, arg);
    else if (name === "floor") w = setFloor(w, arg);
    hud.update(w);
  };
  // The scan: while it runs, each depth read of the step adds its samples. When it has the way round, the fit runs after a short
  // pause (so that the overlay shows that it works), and the house is placed where the walls say the phone is.
  let scan = { samples: [], ...idleScan() };
  let perf = perfNew();                            // what the running scan costs: the time of each look, the time between frames, the memory
  let pace = rateNew();                            // the grid and the time between looks of the running scan, which the frame rate sets
  const later = env.win.setTimeout ? env.win.setTimeout.bind(env.win) : setTimeout;
  const clockMs = () => (env.win.performance && env.win.performance.now ? env.win.performance.now() : Date.now());
  // The scan as it ends, with how it ended and what it cost, for its record and the log.
  const scanEnded = (how) => {
    const cost = perfSummary(perf, pace), l = cost.look_ms, f = cost.frame_ms, h = cost.heap_mb, rt = cost.rate;
    log(`scan cost: ${l ? `look median ${l.median} ms, 95% ${l.p95} ms, most ${l.max} ms over ${l.n} looks` : "no look"}${f ? `, frame median ${f.median} ms, ${cost.slow_frames} of ${f.n} frames over ${PERF_SLOW_FRAME_MS} ms` : ""}${h ? `, memory ${h.start} to ${h.end} MB, most ${h.max} MB` : ", memory not given by the browser"}${scan.vox ? `, ${scan.vox.vox.size} voxels` : ""}`);
    log(`scan rays: ${rt.changes} changes, ${rt.levels.map((v) => `${v.side} by ${v.side} every ${v.every_ms} ms for ${v.s} s`).join(", ") || "no time measured"}, ${rt.depth_repeats} of ${rt.depth_looks} looks read the same depth map again`);
    return { ...scan, ended: how, perf: cost };
  };
  const planeMap = new Map();                      // the vertical planes that the session has detected during the scan, by plane
  const showScan = () => { w = { ...w, scan: { state: scan.state, n: scan.n, cover: scan.cover, verdict: scan.verdict || "", fast: !!scan.fast, stage: scan.stage || "floor", floorHeight: scan.floor && scan.floor.confident ? scan.floor.height : null, steady: !!(scan.live && scan.live.steady), sure: !!(scan.live && scan.live.sure), liveFits: scan.live ? scan.live.fits : 0 } }; };
  // While the walls are scanned, a fit of what the scan has runs in the background every few seconds. When the last fits agree, the place is
  // steady, which is the confidence that the walls in view decide it, and the overlay says so. A place that still moves from fit to fit
  // says that the scan needs more of the room. The scan and its fits go on until the person ends the scan.
  let liveBusy = false, liveFits = [], lastLiveAt = -1e9, liveRun = 0;
  const maybeLiveFit = (time) => {
    if (liveBusy || scan.state !== "scanning" || scan.stage !== "walls" || !scan.vox || scan.vox.looks < SCAN_LIVE_MIN_LOOKS || time - lastLiveAt < SCAN_LIVE_EVERY_MS) return;
    liveBusy = true; lastLiveAt = time;
    const run = liveRun, snap = { ...scan, floor: scan.floor }, wSnap = w, pause = () => new Promise((resolve) => later(resolve, 0));
    const t0 = Date.now();
    scanFitAsync(wSnap, snap, [], pause).then((fit) => {
      liveBusy = false;
      if (done || run !== liveRun || scan.state !== "scanning") return;
      if (fit) liveFits.push({ x: fit.x, y: fit.y, turn: fit.turn, floorId: fit.floorId, gap: fit.gap, hiddenShare: fit.n ? (fit.hidden || 0) / fit.n : 1, n: fit.n, t: (time - (snap.began ?? time)) / 1000, ms: Date.now() - t0 });
      const live = fitStability(liveFits);
      // The latest fit is kept as the scan's best, and the house is placed at it now, so that the person sees it settle, and the end of the
      // scan has no fit left to make.
      scan = { ...scan, live, best: fit || scan.best, fits: liveFits.slice() };
      if (fit) w = scanLive(w, scan, fit);
      log(`live fit ${liveFits.length}: ${fit ? `x ${fit.x.toFixed(2)} y ${fit.y.toFixed(2)} turn ${((fit.turn * 180) / Math.PI).toFixed(0)}° gap ${Number.isFinite(fit.gap) ? fit.gap.toFixed(3) : "none"} hidden ${fit.hidden || 0}` : "none"}, ${live.sure ? "sure" : live.steady ? "steady, weak" : live.spread === null ? "too few" : `moves ${live.spread.toFixed(2)} m, ${((live.turnSpread * 180) / Math.PI).toFixed(0)}°`}, ${Date.now() - t0} ms`);
      // The scan goes on when the place is sure: the fits go on as the person moves through the house, and the person ends the scan
      // when the house lies on the real walls.
      showScan();
      hud.update(w);
    }).catch((e) => { liveBusy = false; log(`live fit threw: ${(e && e.message) || e}`); });
  };
  // The scan's record goes to the server a moment after the scan ends, so that a scan that placed the house wrong can be replayed there.
  // It is best effort, and it is made apart from the end of the scan, whose frames it must not stall.
  const sendRecord = (saved, fit, planesSaved) => {
    if (!env.callWS) return;
    later(() => {
      try {
        // A record over the server's size limit is made again with half the samples and half the looks.
        let record = scanRecord(w, saved, fit, planesSaved);
        if (JSON.stringify(record).length > RECORD_MAX_BYTES) record = scanRecord(w, saved, fit, planesSaved, 0.5);
        Promise.resolve(env.callWS({ type: "padspan_ha/walk_scan_log", record })).catch(() => {});
      } catch (_e) { /* no record */ }
    }, 600);
  };
  const startFit = (how = "done") => {
    const pause = () => new Promise((resolve) => later(resolve, 0));
    // The scan has a best fit: the live fits made it while the scan ran. It becomes the locked alignment at once, with no math at the
    // end of the scan, and no pause of the frames that could cost the tracking.
    if (scan.best) {
      const saved = scanEnded(how), fit = scan.best, planesSaved = [...planeMap.values()];
      log(`scan done: the latest fit is the place, x ${fit.x.toFixed(2)} y ${fit.y.toFixed(2)} turn ${((fit.turn * 180) / Math.PI).toFixed(0)}° floor ${fit.floorId}, ${saved.n} samples`);
      w = scanApply(w, saved, fit);
      scan = { samples: [], ...w.scan };
      sendRecord(saved, fit, planesSaved);
      hud.update(w);
      return;
    }
    // The scan's place in the tracking frame, its samples and its planes are saved before the math starts. The math then runs in slices
    // between the camera's frames, and the alignment that it gives is made from the saved place, so that nothing the phone does while
    // the math runs can move the house: the house is put into the tracking frame, and the tracking frame stays where it is.
    // The floor is worked out again from all the samples, which are more than the live estimate had: the new one is used where it is
    // confident, or where the live one was not.
    const finalFloor = scan.start ? FIT.floorEstimate(scan.samples, scan.start[1]) : null;
    const saved = { ...scanEnded(how), floor: finalFloor && (finalFloor.confident || !(scan.floor && scan.floor.confident)) ? finalFloor : scan.floor }, planesSaved = [...planeMap.values()];
    const fl = saved.floor;
    log(`scan saved: start ${(saved.start || []).map((v) => v.toFixed(2)).join(" ")}, ${saved.n} samples, ${planesSaved.length} planes, floor ${fl && fl.y !== null ? `${fl.y.toFixed(2)} m (${fl.confident ? "sure" : "not sure"}, ${fl.looks} looks)` : "not seen"}`);
    later(async () => {
      let fit = null;
      const t0 = Date.now();
      try { fit = await scanFitAsync(w, saved, planesSaved, pause); } catch (e) { log(`scan fit threw: ${(e && e.message) || e}`); }
      if (done) return;
      log(fit ? `scan fit by ${fit.method}${fit.planes ? ` (${fit.planes} planes)` : ""} x ${fit.x.toFixed(2)} y ${fit.y.toFixed(2)} turn ${((fit.turn * 180) / Math.PI).toFixed(0)}° floor ${fit.floorId} ${fit.inliers}/${fit.n} inliers, gap ${Number.isFinite(fit.gap) ? fit.gap.toFixed(4) : "none"}, ${Date.now() - t0} ms` : "scan fit: none");
      w = scanApply(w, saved, fit);
      scan = { samples: [], ...w.scan };
      sendRecord(saved, fit, planesSaved);
      hud.update(w);
    }, 30);
  };
  // The scan's buttons: start, done (the fit runs with what the scan has) and cancel.
  const scanAct = (how) => {
    if (scan.state === "scanning") {
      if (how === "done") {
        const next = scanFinish(scan);
        scan = { ...next, cover: scan.cover, n: scan.n };
        log(next.state === "fitting" ? `scan done by hand: ${scan.n} samples, ${Math.round(scan.cover * 100)}% round` : "scan cancelled: too few samples");
        showScan();
        if (scan.state === "fitting") startFit();
      } else {
        // A cancelled scan with enough looks sends its record too, with the latest fit if one ran: a scan that found no good place is
        // the one that a replay must explain.
        if ((scan.looks || []).length >= SCAN_CANCEL_RECORD_LOOKS) { log(`scan cancelled: ${scan.n} samples, its record is sent`); sendRecord(scanEnded("cancelled"), scan.best || null, [...planeMap.values()]); }
        scan = { samples: [], ...idleScan() }; w = { ...w, liveAlign: null }; showScan();
      }
      return;
    }
    if (how !== "start" || w.phase !== "place" || !w.depthOn || w.tracking !== "ok") return;
    scan = { samples: [], ...idleScan(), state: "scanning" };
    perf = perfNew();
    pace = rateNew(pace.max);
    liveFits = []; lastLiveAt = -1e9; liveRun += 1;
    w = { ...w, liveAlign: null };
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
  const hud = buildHud(doc, { onAction: act });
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
    let lastHud = 0, lastDepth = -1e9, depth = null, depthLogged = 0, lastDepthError = "", overlayKey = "", gridCache = null, gridLogged = 0, lastScanFrame = null;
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
      // While a scan runs, the time since the frame before is kept, as a part of what the scan costs.
      // The frame rate sets the scan's grid and its time between looks (rateFrame), and each change goes into the log.
      if (scan.state === "scanning") {
        if (lastScanFrame !== null) {
          perfAdd(perf, "frame", time - lastScanFrame);
          const was = pace.level;
          rateFrame(pace, time - lastScanFrame, time);
          if (pace.level !== was) { const lv = RATE_LEVELS[pace.level]; log(`scan rays ${pace.level > was ? "up" : "down"}: ${lv.side} by ${lv.side} every ${lv.everyMs} ms, frame ${pace.median.toFixed(1)} ms against the best ${pace.best.toFixed(1)} ms`); }
        }
        lastScanFrame = time;
      } else lastScanFrame = null;
      // While a scan runs, the depth map is read at a grid of points, and the camera's turn is kept with them.
      if (scan.state === "scanning" && vp && vp.views && vp.views[0] && frame.getDepthInformation && p && time - (scan.lastRead ?? -1e9) >= RATE_LEVELS[pace.level].everyMs) {
        const lookFrom = clockMs();
        try {
          const view = vp.views[0], di = frame.getDepthInformation(view);
          if (di) {
            // A grid's points depend on the projection and on its size only, so a grid is made again only when the projection changes.
            const P = view.projectionMatrix, key = `${P[0]}|${P[5]}|${P[8]}|${P[9]}`, side = RATE_LEVELS[pace.level].side;
            if (!gridCache || gridCache.key !== key) {
              gridCache = { key, grids: new Map() }; hud.setAim(aimBox(P));
              // No grid is finer than the depth map.
              pace.max = rateMaxLevel(aimBox(P), di.width, di.height);
              if (pace.level > pace.max) pace.level = pace.max;
            }
            let grid = gridCache.grids.get(side);
            if (!grid) gridCache.grids.set(side, (grid = FIT.lookGrid(P, FIT.GRID_DEG, side)));
            const tGrid = Date.now(), points = grid.map((g) => ({ u: g.u, v: g.v, depth: di.getDepthInMeters(g.u, g.v) }));
            if (gridLogged < 1) { gridLogged += 1; log(`scan grid read ${Date.now() - tGrid} ms: ${points.length} points, ${points.filter((q) => q.depth > 0).length} with a depth, depth map ${di.width}x${di.height}, grid of at most ${RATE_LEVELS[pace.max].side} by ${RATE_LEVELS[pace.max].side}`); }
            scan = { ...scanAdd(scan, { projectionMatrix: P, orientation: view.transform.orientation }, points, [p.x, p.y, p.z], time), lastRead: time };
            // A level whose looks read the same depth map again goes away.
            const had = pace.repeated;
            rateDepths(pace, points, time);
            if (pace.repeated !== had) log(`scan rays: looks every ${pace.repeated.every_ms} ms read the same depth map again in ${pace.repeated.repeats} of ${pace.repeated.looks} looks, so the scan reads no faster than every ${RATE_LEVELS[pace.level].everyMs} ms`);
            // The look's work is timed, and the page's memory is noted every 30th look, where the browser gives it.
            const lookMs = clockMs() - lookFrom;
            perfAdd(perf, "look", lookMs);
            rateLook(pace, lookMs);
            if (scan.count % 30 === 1 && env.win.performance && env.win.performance.memory) perfHeap(perf, env.win.performance.memory.usedJSHeapSize);
            if (scan.state === "fitting") { log(`scan: ${scan.n} samples, ${Math.round(scan.cover * 100)}% round, the time limit`); startFit("time"); }
          }
        } catch (e) { log(`scan read threw: ${(e && e.message) || e}`); scan = { samples: [], ...idleScan() }; }
        showScan();
        if (w.debug && scan.state === "scanning") w = { ...w, perf: perfSummary(perf, pace) };
        maybeLiveFit(time);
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
      // The overlay: while a scan runs, the confident voxels. They are made again every fourth look, so the key follows the look count
      // in fours.
      const want = scan.state === "scanning" ? `scan:${(scan.count || 0) >> 2}` : "";
      if (want !== overlayKey) {
        overlayKey = want;
        drawer.setOverlay(scan.state === "scanning" && p ? scanOverlay(scan) : new Float32Array(0));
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
