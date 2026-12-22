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
const MIN_LEVEL = 0.3;                 // the horizontal part of a unit view direction, under which the heading is not known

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

/** The alignment from ONE pose: the camera at [x, z] looking along [fx, fz] (the horizontal of its view, in the camera's frame),
 *  where the person says that the phone is on the plan, at q with the heading in degrees (0 is +x, 90 is +y, which is down the
 *  plan). Two points 1.5 m along each of the two directions are the two pins of alignFromPins. Throws WalkError "tilted" where
 *  the camera looks nearly straight up or down, since its heading is then not known. */
export function alignFromPose(p, f, q, headingDeg, zBase = 0, floorY = 0) {
  const n = Math.hypot(f[0], f[1]);
  if (!(n >= MIN_LEVEL)) throw new WalkError("tilted", "the camera looks up or down");
  const u = [f[0] / n, f[1] / n], th = (headingDeg * Math.PI) / 180, h = [Math.cos(th), Math.sin(th)], L = 1.5;
  return alignFromPins(p, q, [p[0] + u[0] * L, p[1] + u[1] * L], [q[0] + h[0] * L, q[1] + h[1] * L], zBase, floorY);
}

/** The alignment as a 4x4 matrix, column-major as WebGL takes it: a point of the house (x and y on the plan, z up) goes to the
 *  camera's frame (x right, y up, z towards the person), the same as houseToAr, so a shader can place the whole house. */
export function alignmentMatrix(al) {
  const tx = al.p0x - al.cos * al.q0x - al.sin * al.q0y, ty = al.floorY - al.zBase, tz = al.p0z + al.sin * al.q0x - al.cos * al.q0y;
  return new Float32Array([al.cos, 0, -al.sin, 0, al.sin, 0, al.cos, 0, 0, 1, 0, 0, tx, ty, tz, 1]);
}
