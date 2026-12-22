// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// The plan geometry helpers that the views copied (T0389, Plan step 4): one point-in-outline test and one clamp.
// Every copy did the same even-odd ray cast and the same clamp. Two copies took the outline first, (P, x, y), and
// keep that order as an alias. A module that imports nothing on purpose keeps its own copy. Imports nothing.

/** Whether (x, y) lies inside the outline P, [[x, y], ...], by the even-odd rule. A point on an edge may fall either way. */
export function inPoly(x, y, P) {
  let c = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[i], b = P[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}

/** v held between lo and hi: lo where v is below it, hi where v is above it. */
export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}
