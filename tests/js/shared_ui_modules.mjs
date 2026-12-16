// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The shared live-time and table modules (T0389), run.
//
//   format   one age format: no "7m 60s", "just now" under a second, "—" when unknown
//   live     a live age holds its moment and counts up at each tick; a template keeps its words
//   moment   an age counts from the snapshot's arrival in the browser, not from the server's clock
//   sort     rows sort by number or text, empty values last, a stable order
//   table    a table starts in its default order; a header click sorts, a second click turns the order round
//
// usage: shared_ui_modules.mjs <repo root>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { pathToFileURL } from "node:url";
const ROOT = process.argv[2];
const { install } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
const VIEWS = ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/";
const LT = await import(pathToFileURL(VIEWS + "live_time.js").href);
const DT = await import(pathToFileURL(VIEWS + "data_table.js").href);

const failures = [];
const cases = {};
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v; else if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  if (!Array.isArray(children)) children = [children];
  for (const c of children) { if (c == null) continue; if (typeof c === "string" || typeof c === "number") n.appendChild(document.createTextNode(String(c))); else n.appendChild(c); }
  return n;
}
const txt = (n) => (n._text || "") + (n.textContent || "");

// ── format ───────────────────────────────────────────────────────────────────
const F = LT.formatAge;
check("format: 479.6 s is 7m 59s, never 7m 60s", F(479.6) === "7m 59s", F(479.6));
check("format: under a second is just now, 59.9 s is 59s", F(0.4) === "just now" && F(59.9) === "59s", [F(0.4), F(59.9)]);
check("format: hours and days", F(3661) === "1h 1m" && F(90061) === "1d 1h", [F(3661), F(90061)]);
check("format: unknown is a dash", F(NaN) === "—" && F(undefined) === "—" && F("x") === "—");

// ── live ─────────────────────────────────────────────────────────────────────
const root = el("div");
const now = Date.now();
const a = LT.liveAge(now - 5000);
const b = LT.liveAge(now - 10000, "Listening… {age}");
root.appendChild(a); root.appendChild(b);
check("live: an age holds its moment", /^\d+$/.test(a.getAttribute("data-since") || ""), a.getAttribute("data-since"));
const changed = LT.tick(root, now + 60000);
check("live: a tick counts every age up", a.textContent === "1m 5s" && b.textContent === "Listening… 1m 10s" && changed === 2,
  [a.textContent, b.textContent, changed]);
check("live: a second tick at the same time writes nothing", LT.tick(root, now + 60000) === 0);
check("live: an unknown moment shows a dash and holds none", txt(LT.liveAge(null)).includes("—") && !LT.liveAge(null).getAttribute("data-since"));

// ── moment ───────────────────────────────────────────────────────────────────
const ctx = { state: { live: { snapshot: { _receivedAt: 1_000_000 } } } };
check("moment: an age counts from the snapshot's arrival", LT.momentOf(ctx, 7) === 993_000 && LT.momentOf(ctx, null) === null,
  [LT.momentOf(ctx, 7), LT.momentOf(ctx, null)]);

// ── sort ─────────────────────────────────────────────────────────────────────
const rows = [{ n: "b", v: -60 }, { n: "a", v: null }, { n: "c", v: -28 }, { n: "d", v: -60 }];
const byV = { key: "v", get: r => r.v, type: "num" };
check("sort: numbers descending, empty last, ties in their order",
  DT.sortRows(rows, byV, "desc").map(r => r.n).join("") === "cbda", DT.sortRows(rows, byV, "desc").map(r => r.n));
check("sort: numbers ascending, empty still last", DT.sortRows(rows, byV, "asc").map(r => r.n).join("") === "bdca",
  DT.sortRows(rows, byV, "asc").map(r => r.n));
check("sort: text by the user's language, numbers inside text in order",
  DT.sortRows([{ s: "Kiosk 10" }, { s: "kiosk 2" }, { s: "Attic" }], { get: r => r.s }, "asc").map(r => r.s).join("|") === "Attic|kiosk 2|Kiosk 10");

// ── table ────────────────────────────────────────────────────────────────────
DT.resetSorts();
const srcRows = [{ s: "Bathroom", r: -57 }, { s: "Kitchen", r: -28 }, { s: "hci0", r: -86 }];
const cols = [{ key: "s", label: "Source", get: r => r.s }, { key: "bar", label: "Signal" }, { key: "r", label: "dBm", get: r => r.r, type: "num", first: "desc" }];
const table = DT.sortableTable({ el, id: "test-sources", columns: cols, rows: srcRows, row: r => el("tr", {}, [el("td", {}, r.s)]),
  defaultSort: { key: "r", dir: "desc" } });
const order = () => [...table.querySelectorAll("td")].map(td => td.textContent);
check("table: the default order is strongest first", order().join("|") === "Kitchen|Bathroom|hci0", order());
const th = (k) => [...table.querySelectorAll("th")].find(n => n.getAttribute("data-sort-key") === k);
check("table: a column with no value does not sort", !table.querySelectorAll("th")[1].getAttribute("data-sort-key"));
th("s").click();
check("table: a header click sorts by that column", order().join("|") === "Bathroom|hci0|Kitchen" && th("s").getAttribute("aria-sort") === "ascending", order());
th("s").click();
check("table: a second click turns the order round", order().join("|") === "Kitchen|hci0|Bathroom" && th("s").getAttribute("aria-sort") === "descending", order());
const again = DT.sortableTable({ el, id: "test-sources", columns: cols, rows: srcRows, row: r => el("tr", {}, [el("td", {}, r.s)]),
  defaultSort: { key: "r", dir: "desc" } });
check("table: a redraw keeps the order the user chose", [...again.querySelectorAll("td")].map(td => td.textContent).join("|") === "Kitchen|hci0|Bathroom");

console.log(JSON.stringify({ cases, failures }));
