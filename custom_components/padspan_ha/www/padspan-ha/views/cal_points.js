// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// The rows of Calibration's points list (T0389). A point taken by hand or by a robot vacuum run is a row of its own.
// A pinned device's automatic copies ("[auto]" labels, presence_coordinator.py _inject_beacon_calibration: one each
// 10 min, at most 50) are one row for the device, as the fingerprint match takes them (calibration_store.match_points).

export const AUTO_LABEL = "[auto]";
export const ROBOT_LABEL = "[robot]";

/** [{kind: "own" | "auto", key: device id ("" for "own"), pts: [point]}], in the points' order. */
export function groupCalPoints(points) {
  const rows = [];
  const byKey = new Map();
  for (const p of points || []) {
    if (!p || typeof p !== "object") continue;
    if (!String(p.label || "").startsWith(AUTO_LABEL)) { rows.push({ kind: "own", key: "", pts: [p] }); continue; }
    const key = String(p.device_id || "");
    if (!byKey.has(key)) { const r = { kind: "auto", key, pts: [] }; byKey.set(key, r); rows.push(r); }
    byKey.get(key).pts.push(p);
  }
  return rows;
}

/** The row's newest point time, in ms on the browser's clock, or null. */
export function newestOf(row) {
  return row.pts.reduce((a, p) => Math.max(a, Date.parse(p.collected_at || "") || 0), 0) || null;
}

/** The row's newest point: its room and floor are the row's. */
export function lastOf(row) {
  return row.pts.reduce((a, p) => (String(p.collected_at || "") > String(a.collected_at || "") ? p : a), row.pts[0]);
}

/** The highest receiver count that one point in the row has. */
export function receiversOf(row) {
  return Math.max(0, ...row.pts.map(p => (Array.isArray(p.scanner_readings) ? p.scanner_readings.length : 0)));
}

/** A row's label as stored, without PadSpan's own mark. */
export function storedLabel(row) {
  return String(lastOf(row).label || "").replace(/^\[auto\]\s*/, "");
}
