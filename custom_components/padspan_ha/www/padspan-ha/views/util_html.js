// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// One HTML escape for PadSpan's UI (T0389, Plan step 4).
//
// The views kept their own copies, and the copies differed: most wrote String(s || ""), so the number 0 became an
// empty text and a count of 0 showed blank, and most left ' as it was, so a value inside an attribute in single
// quotes could end it. This one is the panel's own esc (panel.js): it keeps 0, and it escapes & < > " and '.
// For markup built as a string, an SVG text included. el() and textContent take plain text and need no escape.

/** The text of `s` made safe inside HTML or SVG markup and its attributes. null and undefined give "". */
export function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
