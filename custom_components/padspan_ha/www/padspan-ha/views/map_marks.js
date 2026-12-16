// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// The colours that mean the same thing on every map (T0389): a beacon pinned in the fabric, and a pin moved in a
// draft that is not saved yet. Mapping → Layout and Calibration → Beacon Tune both draw with them.

/** A beacon with a fabric pin (beacon_positions_m): "it never moves". */
export const PIN_FILL = "#e879f9";

/** A pin moved in a draft and not saved yet. */
export const MOVED_FILL = "#fbbf24";

/** An unpinned beacon heard now, and one not heard now. */
export const HEARD_FILL = "#52b788";
export const BEACON_FILL = "#5eead4";

/** The one test of "pinned" on a map: the model holds a fabric pin for this key (beacon_positions_m). A placement
 *  on a plan is no pin: Beacon Tune drew an unpinned beacon as pinned while it read the placement (T0389). */
export function isPinnedIn(model, key) {
  return !!(key && model && model.beacon_positions_m && model.beacon_positions_m[key]);
}

/** A beacon's fill on a map: the pin colour when pinned, else green while heard, else teal. */
export function beaconFill({ pinned = false, heard = false } = {}) {
  return pinned ? PIN_FILL : heard ? HEARD_FILL : BEACON_FILL;
}
