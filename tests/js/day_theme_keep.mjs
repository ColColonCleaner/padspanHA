// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Which box keeps a big drawing's night ground (day_theme.js attachDayTheme, keepDrawings), RUN (T0389): under Day,
// Mapping's stage (.mapstage, its background from a class) is the box, not the whole Edit card around it; under a
// palette, whose cards are dark anyway, the card is.
//
// usage: day_theme_keep.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: day_theme_keep.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

try {
  const DAY = await import(pathToFileURL(join(WWW, "day_theme.js")).href);
  /** A card holding Mapping's stage holding a big drawing; which of the two the theme keeps at night. */
  const kept = (color) => {
    const root = document.createElement("div"), card = document.createElement("div"), stage = document.createElement("div");
    const svg = document.createElement("svg");
    card.className = "card"; stage.className = "mapstage";
    svg.getBoundingClientRect = () => ({ width: 600, height: 400, top: 0, left: 0, right: 600, bottom: 400 });
    stage.appendChild(svg); card.appendChild(stage); root.appendChild(card);
    const off = DAY.attachDayTheme(root, color ? { color } : {});
    const out = { card: card.hasAttribute("data-keep-night"), stage: stage.hasAttribute("data-keep-night") };
    if (typeof off === "function") off();
    return out;
  };
  check("day: Mapping's stage keeps the night ground, not its whole card", kept(null), { card: false, stage: true });
  check("palette: the card keeps it, its cards are dark anyway", kept(DAY.paletteColor("ocean")), { card: true, stage: false });
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
