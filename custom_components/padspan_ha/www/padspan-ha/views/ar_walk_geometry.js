// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The geometry of the walking calibration's page (T0389 A307): the camera's frame tied to the house's by two pins
// (the same arithmetic as walk_track.py, on the same test vectors in tests/data/walk_vectors.json), and the walls of the
// house as faces and edges to draw over the camera. No DOM, no three.js and no Home Assistant here, so node runs it.
//
// The camera's frame is WebXR's: x to the right, y up, z towards the person. The house is PadSpan's metres: x to the right,
// y down the page, z up. The plan is the view from above, so the camera's (x, z) is the plan's (x, y) with a turn and a
// shift and no mirror. The scale is 1.

const MIN_PIN_SPAN_M = 1.0;
const PIN_SPAN_TOLERANCE = 0.15;

export class WalkError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

/** The alignment from two pins: p are the camera's [x, z], q the plan's [x, y]. zBase: the house elevation of the floor that
 *  the phone stood on at the first pin. floorY: the camera frame's height of that floor. */
export function alignFromPins(p1, q1, p2, q2, zBase = 0, floorY = 0) {
  const dpx = p2[0] - p1[0], dpz = p2[1] - p1[1], dqx = q2[0] - q1[0], dqy = q2[1] - q1[1];
  const lp = Math.hypot(dpx, dpz), lq = Math.hypot(dqx, dqy);
  if (lp < MIN_PIN_SPAN_M || lq < MIN_PIN_SPAN_M) throw new WalkError("pins_too_close", `the pins are ${Math.min(lp, lq).toFixed(2)}m apart`);
  if (Math.abs(lp - lq) > PIN_SPAN_TOLERANCE * Math.max(lp, lq)) throw new WalkError("pins_disagree", `the camera walked ${lp.toFixed(2)}m, the plan says ${lq.toFixed(2)}m`);
  const turn = Math.atan2(dqy, dqx) - Math.atan2(dpz, dpx);
  return { cos: Math.cos(turn), sin: Math.sin(turn), p0x: p1[0], p0z: p1[1], q0x: q1[0], q0y: q1[1], zBase: Number(zBase), floorY: Number(floorY) };
}

/** A point of the camera's frame in the house's metres: [x, y, z]. */
export function toHouse(al, ax, ay, az) {
  const dx = ax - al.p0x, dz = az - al.p0z;
  return [al.q0x + al.cos * dx - al.sin * dz, al.q0y + al.sin * dx + al.cos * dz, al.zBase + (ay - al.floorY)];
}

/** A point of the house in the camera's frame: [x, y, z]. The inverse of toHouse, which a page needs to draw the house
 *  where the camera sees it. */
export function houseToAr(al, x, y, z) {
  const dx = x - al.q0x, dy = y - al.q0y;
  return [al.p0x + al.cos * dx + al.sin * dy, al.floorY + (z - al.zBase), al.p0z - al.sin * dx + al.cos * dy];
}

/** The alignment moved by a nudge, for putting the model right by eye: the house shifts by (dx, dy) metres on the plan and
 *  turns by deg degrees about the first pin. */
export function nudged(al, dx = 0, dy = 0, deg = 0) {
  const th = (deg * Math.PI) / 180, c = Math.cos(th), s = Math.sin(th);
  return { ...al, cos: al.cos * c - al.sin * s, sin: al.sin * c + al.cos * s, q0x: al.q0x + dx, q0y: al.q0y + dy };
}

/** The start of the walk as a state that the page moves with each tap on the plan. phase: pin1 | pin2 | aligned. The pins are
 *  the camera's [x, z] and the plan's [x, y]. A tap that the arithmetic refuses leaves the phase at pin2 and says why. */
export function newPins() {
  return { phase: "pin1", p1: null, q1: null, p2: null, q2: null, al: null, dx: 0, dy: 0, deg: 0, error: "" };
}
export function tapPin(st, plan, cam, zBase = 0, floorY = 0) {
  const s = { ...st, error: "" };
  if (st.phase === "pin1") return { ...s, phase: "pin2", p1: cam, q1: plan };
  if (st.phase === "pin2") {
    try { return { ...s, phase: "aligned", p2: cam, q2: plan, al: alignFromPins(st.p1, st.q1, cam, plan, zBase, floorY) }; }
    catch (e) { return { ...s, error: e.code || String(e) }; }
  }
  return s;
}
/** The alignment to draw with: the pins' alignment moved by the nudge so far. null before the second pin. */
export function currentAlignment(st) { return st.al ? nudged(st.al, st.dx, st.dy, st.deg) : null; }
export function nudge(st, dx = 0, dy = 0, deg = 0) { return { ...st, dx: st.dx + dx, dy: st.dy + dy, deg: st.deg + deg }; }
export function resetPins() { return newPins(); }

/** The walls of the house as faces: one for each edge of each room's outline, from the floor's base to its height.
 *  rooms: {room: {floor_id, type: "poly", points_m: [[x, y], ...]}}, as the model holds them. bases: {floor_id: elevation}.
 *  A room with fewer than 3 points, or on a floor with no base, gives none. {room, floor_id, a: [x, y], b: [x, y], z0, z1}. */
export function wallQuads(rooms, bases, heightM = 2.4) {
  const out = [];
  for (const [room, g] of Object.entries(rooms || {})) {
    if (!g || g.type !== "poly" || !Array.isArray(g.points_m) || g.points_m.length < 3) continue;
    const base = bases ? bases[g.floor_id] : undefined;
    if (typeof base !== "number") continue;
    const pts = g.points_m;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      if (a[0] === b[0] && a[1] === b[1]) continue;
      out.push({ room, floor_id: g.floor_id, a: [Number(a[0]), Number(a[1])], b: [Number(b[0]), Number(b[1])], z0: base, z1: base + heightM });
    }
  }
  return out;
}

/** The same faces in the camera's frame: each corner through houseToAr, as four [x, y, z] corners (a, b, b up, a up). */
export function quadsInAr(al, quads) {
  return quads.map((q) => ({ room: q.room, floor_id: q.floor_id, corners: [
    houseToAr(al, q.a[0], q.a[1], q.z0), houseToAr(al, q.b[0], q.b[1], q.z0), houseToAr(al, q.b[0], q.b[1], q.z1), houseToAr(al, q.a[0], q.a[1], q.z1),
  ] }));
}
