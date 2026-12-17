// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The private numbers page (server/pad_report/pad.js), RUN on stand-ins for its page's elements (index.php), with the
// model it fetches served here (T0389):
//   stale    a model the 5-minute build has not renewed is never "All normal": the pill says how old it is, the
//            attention box says it was not checked, the tiles grey out, and the minute's check fetches again
//   fresh    a current model with nothing to look at says "All normal" in both, and the minute's check fetches nothing
//   shift    a tile above or below normal is coloured by its direction: the good way blue, the bad way orange
//
// usage: pad_page.mjs <repo root>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = process.argv[2];
if (!ROOT) { console.error("usage: pad_page.mjs <repo root>"); process.exit(2); }
const { install } = await import(pathToFileURL(join(ROOT, "tests", "js", "dom_shim.mjs")).href);
install(globalThis);
const SRC = readFileSync(join(ROOT, "server", "pad_report", "pad.js"), "utf-8");

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures.push(name); cases[name] = `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`; }
  else if (!(name in cases)) cases[name] = "ok";
};
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => (globalThis._realSetTimeout || setTimeout)(r, 0)); };
const all = (n, out = []) => { for (const c of n.children || []) { out.push(c); all(c, out); } return out; };

const IDS = ["adopt", "adopt-legend", "adopt-table", "app", "attention", "ba", "digest", "else", "funnel", "funnel-cap", "gen",
  "goal-bar", "goal-cap", "health", "issues", "loaderr", "loading", "ns", "ns-cap", "ns-legend", "ns-table", "perf", "pro",
  "pro-nums", "pro-t", "same-age", "setup", "setup-cap", "setup-card", "small", "sources", "src-cap", "tiles", "tip", "vtop",
  "watch"];

/** The page as index.php writes it, the script run on it, and the model served; what the page then shows. */
async function page(model) {
  document.body.replaceChildren();
  document.body.dataset.src = "digest.php";
  for (const id of IDS) { const d = document.createElement("div"); d.id = id; document.body.appendChild(d); }
  for (const id of ["theme", "refresh"]) { const b = document.createElement("button"); b.id = id; document.body.appendChild(b); }
  // <span class="pill" id="status"><span class="dot"></span><span>Loading…</span></span>
  const status = document.createElement("span"), dot = document.createElement("span"), word = document.createElement("span");
  status.id = "status"; status.className = "pill"; dot.className = "dot"; word.textContent = "Loading…";
  status.append(dot, word);
  // The shim reads no :last-child; the pill's own query answers for its two children.
  status.querySelector = (s) => (s === ".dot" ? dot : s === "span:last-child" ? word : null);
  document.body.appendChild(status);
  // The loader's box, with Element.after as the page has it.
  const loaderr = document.getElementById ? document.getElementById("loaderr") : all(document.body).find(n => n.id === "loaderr");
  loaderr.after = (n) => { const kids = Array.from(document.body.children); document.body.insertBefore(n, kids[kids.indexOf(loaderr) + 1] || null); };
  const fetched = [], ticks = [];
  globalThis.fetch = async (url) => { fetched.push(String(url)); return { status: 200, ok: true, json: async () => ({ model: JSON.parse(JSON.stringify(model)) }) }; };
  globalThis.setInterval = (fn, ms) => { ticks.push([fn, ms]); return ticks.length; };
  globalThis.location = { reload() {} };
  new Function(SRC)();
  await settle();
  const byId = (id) => all(document.body).find(n => n.id === id);
  const minute = ticks.find(([, ms]) => ms === 60000);
  const before = fetched.length;
  if (minute) { minute[0](); await settle(); }
  return {
    pill: word.textContent, attention: byId("attention").textContent, tilesStale: byId("tiles").classList.contains("stale"),
    pillStale: status.classList.contains("stale"), staleBox: byId("stale") && !byId("stale").hidden ? byId("stale").textContent : null,
    shifts: all(byId("tiles")).filter(n => /\bst\b/.test(n.className || "")).map(n => [n.className, n.textContent]),
    refetched: fetched.length - before,
    legend: byId("ns-legend").textContent, tiles: byId("tiles").textContent,
  };
}

const NOW = Date.now();
const iso = (msAgo) => new Date(NOW - msAgo).toISOString();
const MODEL = (over = {}) => ({ generated: "2026-12-17 10:00", generated_iso: iso(60_000), stale_after_s: 600, needs_attention: [],
  tiles: [], ...over });

try {
  const fresh = await page(MODEL());
  check("fresh: All normal in the pill and the attention box; nothing fetched on the minute",
    [fresh.pill, fresh.attention.startsWith("✓ All normal"), fresh.tilesStale, fresh.staleBox, fresh.refetched],
    ["All normal", true, false, null, 0]);

  const stale = await page(MODEL({ generated_iso: iso(20 * 60_000) }));
  check("stale: never All normal; the pill and the box say how old; the tiles grey out; the minute fetches again",
    [stale.pill, stale.attention.startsWith("Not checked for 20 min"), stale.attention.includes("All normal"), stale.tilesStale,
     stale.pillStale, !!stale.staleBox && stale.staleBox.startsWith("Data is 20 min old. "), stale.refetched],
    ["Data is 20 min old", true, false, true, true, true, 1]);

  const tile = (label, state, better) => ({ label, value: 10, unit: "homes", cmp: "last week", state, better });
  const shifted = await page(MODEL({ tiles: [tile("Up, good", "above", "up"), tile("Down, bad", "below", "up"),
    tile("Up, bad", "above", "down"), tile("Plain", "normal", "up")] }));
  check("shift: above and below normal coloured by direction",
    shifted.shifts, [["st above shift-good", "↑ above normal"], ["st below shift-bad", "↓ below normal"],
                     ["st above shift-bad", "↑ above normal"], ["st normal", "normal"]]);

  // The growth chart's campaigns come from the model's markers (markers.ranges), never from dates in the page; a tile
  // carries its sub line under its unit.
  const days = ["2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"];
  const marked = await page(MODEL({
    ns: { yday: 120, typ: 110, goal: 1000 }, series: days.map((d, i) => ({ d, v: 100 + i, avg: 100 + i, lo: 95, hi: 115 })),
    markers: { ranges: [{ label: "Forum launch week", from: "2026-12-11", to: "2026-12-13", kind: "launch" }] },
    tiles: [{ ...tile("Homes", "normal", "up"), sub: "of 140 opted in" }] }));
  check("markers: the growth chart's campaign comes from markers.ranges", marked.legend.includes("Forum launch week"), true);
  check("sub: a tile shows its sub line", marked.tiles.includes("of 140 opted in"), true);
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
process.exit(0);
