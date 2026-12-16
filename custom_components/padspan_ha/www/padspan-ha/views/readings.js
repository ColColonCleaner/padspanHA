// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// A collection's readings for each receiver, in the order of a list of signals: strongest first (T0389). Calibration
// → Pin & Listen showed "Collection complete" in the order the receivers first answered, so -34 dBm came before
// -75 dBm and -54 dBm after both. The sort is the shared table's (views/data_table.js sortRows).

const DT = await import(`./data_table.js${new URL(import.meta.url).search}`);

/** The mean of a reading's samples in dBm, or null for a reading with none. */
export function meanRssi(rd) {
  const s = rd && Array.isArray(rd.samples) ? rd.samples : [];
  return s.length ? s.reduce((a, b) => a + b, 0) / s.length : null;
}

/** {source: {name, samples}} as [{src, rd, mean}], strongest mean first; a reading with no sample last, and equal
 *  means in their order. */
export function strongestFirst(readings) {
  const rows = Object.entries(readings || {}).map(([src, rd]) => ({ src, rd, mean: meanRssi(rd) }));
  return DT.sortRows(rows, { get: r => r.mean, type: "num" }, "desc");
}
