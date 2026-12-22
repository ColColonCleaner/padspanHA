// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The shared live-time and table modules (T0389), run.
//
//   format   one age format: no "7m 60s", "0s" under a second, "—" when unknown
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
check("format: under a second is 0s, so a caller's ' ago' never reads 'just now ago'; 59.9 s is 59s",
  F(0.4) === "0s" && F(0) === "0s" && F(-0.2) === "0s" && F(59.9) === "59s", [F(0.4), F(0), F(-0.2), F(59.9)]);
const agoTpl = LT.liveAge(Date.now(), "{age} ago");
check("format: a live age with ' ago' just made reads 0s ago", agoTpl.textContent === "0s ago", agoTpl.textContent);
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
const none = DT.sortableTable({ el, id: "test-empty", columns: cols, rows: [], row: r => el("tr"), empty: "No sources." });
check("table: an empty table shows its one empty row across every column",
  none.querySelectorAll("tr").length === 2 && txt(none).includes("No sources.") && none.querySelector("td").getAttribute("colspan") === "3");
check("table: a redraw keeps the order the user chose", [...again.querySelectorAll("td")].map(td => td.textContent).join("|") === "Kitchen|hci0|Bathroom");
{
  // A list that groups its rows (the Overview device list) forms its groups again after each sort.
  const seen = [];
  const nodes = new Map(srcRows.map(r => [r, el("tr", {}, [el("td", {}, r.s)])]));
  const grouped = DT.sortableTable({ el, id: "test-after", columns: cols, rows: srcRows, row: r => nodes.get(r),
    defaultSort: { key: "r", dir: "desc" }, after: (tb, sorted) => seen.push([tb.tagName, sorted.map(r => r.s).join("|")]) });
  const before = nodes.get(srcRows[0]);
  [...grouped.querySelectorAll("th")].find(n => n.getAttribute("data-sort-key") === "s").click();
  check("table: after runs at each fill with the body and the rows in their new order",
    seen.length === 2 && String(seen[0][0]).toLowerCase() === "tbody" && seen[0][1] === "Kitchen|Bathroom|hci0" && seen[1][1] === "Bathroom|hci0|Kitchen", seen);
  // Row 0 is the header row. After the sort by Source, Bathroom (the same node as before) is the first body row.
  const trs = [...grouped.querySelectorAll("tr")];
  check("table: a sort moves the same row nodes, so a row keeps its filter state", trs.length === 4 && trs[1] === before, trs.length);
}

// ── keep ──────────────────────────────────────────────────────────────────
// A table kept across a poll's redraws (keep, key, sig): the same table and row nodes, a row drawn again only when it
// changed, a focused row kept until the focus leaves it, and always what a new table shows (T0389).
{
  DT.resetSorts();
  const mkRow = (r) => el("tr", { "data-k": r.k }, [el("td", {}, r.s), el("td", {}, String(r.v))]);
  const kcols = [{ key: "s", label: "Name", get: r => r.s }, { key: "v", label: "Value", get: r => r.v, type: "num" }];
  const keepObj = {};
  const opts = (rows, extra = {}) => ({ el, id: "test-keep", columns: kcols, rows, row: mkRow, defaultSort: { key: "s", dir: "asc" },
    key: r => r.k, sig: r => `${r.s}|${r.v}`, keep: keepObj, ...extra });
  const trs = (t) => [...t.querySelectorAll("tr")].filter(n => n.getAttribute("data-k"));
  const A = [{ k: "a", s: "Alpha", v: 1 }, { k: "b", s: "Beta", v: 2 }, { k: "c", s: "Gamma", v: 3 }];
  const t1 = DT.sortableTable(opts(A));
  const first = trs(t1);
  const t2 = DT.sortableTable(opts(A.map(r => ({ ...r }))));
  check("keep: the same rows again keep the table and every row node",
    t2 === t1 && first.length === 3 && trs(t2).every((n, i) => n === first[i]));
  DT.sortableTable(opts([{ k: "a", s: "Alpha", v: 1 }, { k: "b", s: "Beta", v: 9 }, { k: "c", s: "Gamma", v: 3 }]));
  const changed = trs(t1);
  check("keep: a changed row alone is drawn again",
    changed[0] === first[0] && changed[1] !== first[1] && changed[2] === first[2] && txt(changed[1]).includes("9"));
  const C = [{ k: "a", s: "Alpha", v: 1 }, { k: "d", s: "Delta", v: 4 }, { k: "c", s: "Gamma", v: 3 }];
  DT.sortableTable(opts(C));
  const c3 = trs(t1);
  check("keep: a row that leaves goes, and a new one takes its sorted place",
    c3.map(n => n.getAttribute("data-k")).join("") === "adc" && c3[0] === first[0] && c3[2] === first[2]);
  const fresh = DT.sortableTable({ ...opts(C), keep: null });
  check("keep: a kept table shows what a new table shows", trs(fresh).map(txt).join("|") === c3.map(txt).join("|"));
  [...t1.querySelectorAll("th")].find(n => n.getAttribute("data-sort-key") === "v").click();
  check("keep: a header click sorts the newest rows", trs(t1).map(n => n.getAttribute("data-k")).join("") === "dca");
  DT.sortableTable(opts([]));
  check("keep: no rows leave only the empty row", trs(t1).length === 0);
  DT.sortableTable(opts([], { empty: "Nothing here." }));
  check("keep: the empty words show in the kept table", txt(t1).includes("Nothing here."));
  // Focus: the shim has no getRootNode, so a test root stands in for the document, as in atlas_keep_card.mjs.
  const proto = Object.getPrototypeOf(document.createElement("div"));
  const hadRoot = Object.prototype.hasOwnProperty.call(proto, "getRootNode") ? proto.getRootNode : undefined;
  proto.getRootNode = function () { let n = this; while (n.parentNode) n = n.parentNode; return n; };
  try {
    const keepF = {};
    const fopts = (rows) => ({ el, id: "test-keep-focus", columns: kcols, rows, row: mkRow, key: r => r.k, sig: r => `${r.s}|${r.v}`, keep: keepF });
    const screen = document.createElement("div");
    const tf = DT.sortableTable(fopts(A));
    screen.appendChild(tf);
    const held = trs(tf)[1], input = held.querySelector("td");
    screen.activeElement = input;
    DT.sortableTable(fopts([{ k: "a", s: "Alpha", v: 1 }, { k: "b", s: "Beta", v: 7 }, { k: "c", s: "Gamma", v: 3 }]));
    const kept = trs(tf)[1] === held;
    screen.activeElement = null;
    DT.sortableTable(fopts([{ k: "a", s: "Alpha", v: 1 }, { k: "b", s: "Beta", v: 7 }, { k: "c", s: "Gamma", v: 3 }]));
    const redrawn = trs(tf)[1] !== held && txt(trs(tf)[1]).includes("7");
    check("keep: a row holding the focused control keeps its node, and is drawn again once the focus leaves", kept && redrawn, { kept, redrawn });
    // keepFocus false: a redraw after a click draws the changed row again, though its clicked button keeps the focus.
    const held2 = trs(tf)[1];
    screen.activeElement = held2.querySelector("td");
    DT.sortableTable({ ...fopts([{ k: "a", s: "Alpha", v: 1 }, { k: "b", s: "Beta", v: 8 }, { k: "c", s: "Gamma", v: 3 }]), keepFocus: false });
    check("keep: with keepFocus false, a changed row is drawn again while it holds the focus",
      trs(tf)[1] !== held2 && txt(trs(tf)[1]).includes("8"));
    screen.activeElement = null;
  } finally {
    if (hadRoot === undefined) delete proto.getRootNode; else proto.getRootNode = hadRoot;
  }
}

// ── hostsort ──────────────────────────────────────────────────────────────
// The caller holds the order (sorted, onSort), as the Lights index's hosts do: two states, and no order of its own.
{
  DT.resetSorts();
  const hcols = [{ key: "s", label: "Name", get: r => r.s, first: "asc" }, { key: "v", label: "Value", get: r => r.v, type: "num", first: "asc" }];
  const R = [{ s: "Gamma", v: 105 }, { s: "Alpha", v: 9 }, { s: "Beta", v: 68 }];
  let asked = "unset";
  const draw = (sorted) => DT.sortableTable({ el, id: "test-host", columns: hcols, rows: R, row: r => el("tr", {}, [el("td", {}, r.s)]),
    sorted, onSort: (next) => { asked = next; } });
  const names = (t) => [...t.querySelectorAll("td")].map(td => td.textContent).join("|");
  const head = (t, k) => [...t.querySelectorAll("th")].find(n => n.getAttribute("data-sort-key") === k);
  let tb = draw(null);
  check("hostsort: with no order the rows stay as given", names(tb) === "Gamma|Alpha|Beta");
  head(tb, "v").click();
  const click1 = asked;
  tb = draw(click1);
  const asc = names(tb);
  head(tb, "v").click();
  const click2 = asked;
  tb = draw(click2);
  const desc = names(tb);
  head(tb, "v").click();
  const click3 = asked;
  check("hostsort: a click asks for the first order, then the other, then the first again, in numeric order",
    JSON.stringify(click1) === '{"key":"v","dir":"asc"}' && asc === "Alpha|Beta|Gamma" && JSON.stringify(click2) === '{"key":"v","dir":"desc"}'
    && desc === "Gamma|Beta|Alpha" && JSON.stringify(click3) === '{"key":"v","dir":"asc"}', { click1, asc, click2, desc, click3 });
  check("hostsort: the table keeps no order of its own", DT.sortOf("test-host", null) === null);
}

// ── marks ────────────────────────────────────────────────────────────────────
// One rule for a beacon's colour on every map (views/map_marks.js, T0389): only a fabric pin is "pinned".
{
  const MK = await import(pathToFileURL(VIEWS + "map_marks.js").href);
  const model = { beacon_positions_m: { "ble:P": { x_m: 1, y_m: 2 } } };
  check("marks: a key with a fabric pin is pinned", MK.isPinnedIn(model, "ble:P") === true);
  check("marks: a beacon placed on a plan with no fabric pin is not pinned",
    MK.isPinnedIn(model, "ble:U") === false && MK.isPinnedIn({}, "ble:P") === false && MK.isPinnedIn(null, "ble:P") === false
    && MK.isPinnedIn(model, "") === false);
  check("marks: pinned takes the pin colour, heard or not",
    MK.beaconFill({ pinned: true, heard: true }) === MK.PIN_FILL && MK.beaconFill({ pinned: true }) === MK.PIN_FILL);
  check("marks: an unpinned beacon is green while heard, teal otherwise, never the pin colour",
    MK.beaconFill({ heard: true }) === MK.HEARD_FILL && MK.beaconFill({}) === MK.BEACON_FILL
    && ![MK.HEARD_FILL, MK.BEACON_FILL].includes(MK.PIN_FILL));
}

// ── readings ─────────────────────────────────────────────────────────────────
// A collection's receivers as a list of signals (views/readings.js, T0389): Pin & Listen's "Collection complete"
// showed the order they first answered, -34 dBm, -75 dBm, -65 dBm, -54 dBm ... (the owner's screenshot).
{
  const RD = await import(pathToFileURL(VIEWS + "readings.js").href);
  const rd = (...s) => ({ name: "", samples: s });
  const got = RD.strongestFirst({ gb: rd(-34, -34), hci0: rd(-75), b1: rd(-66, -64), off: rd(-54), ws: rd(-78), none: rd() });
  check("readings: strongest mean first, as the screenshot's receivers should stand",
    got.map(r => r.src).join(" ") === "gb off b1 hci0 ws none", got.map(r => `${r.src}:${r.mean}`));
  check("readings: a receiver with no sample has no mean and stands last",
    RD.meanRssi(rd()) === null && got[got.length - 1].src === "none");
  const tie = RD.strongestFirst({ a: rd(-60), b: rd(-60), c: rd(-60) });
  check("readings: equal means keep their order", tie.map(r => r.src).join("") === "abc");
  check("readings: nothing collected is an empty list", RD.strongestFirst(null).length === 0 && RD.strongestFirst({}).length === 0);
}

// ── ask ──────────────────────────────────────────────────────────────────────
// A dialog host like panel.js: openModal keeps the close callback, closeModal calls it once.
const ASK = await import(pathToFileURL(VIEWS + "ask.js").href);
function host() {
  const h = { body: null, title: "", onClose: null, opened: 0 };
  h.ctx = { helpers: { el }, actions: {
    openModal: (title, body, sub, onClose) => { if (h.onClose) { const f = h.onClose; h.onClose = null; f(); } h.title = title; h.body = body; h.onClose = onClose || null; h.opened++; },
    closeModal: () => { h.body = null; if (h.onClose) { const f = h.onClose; h.onClose = null; f(); } },
  } };
  h.btn = (which) => h.body && h.body.querySelector(`[data-ask="${which}"]`);
  return h;
}
{
  const h = host();
  const p = ASK.ask(h.ctx, { title: "Delete map", text: "Delete it?", yes: "Delete", danger: true });
  const yes = h.btn("yes");
  check("ask: the panel's own dialog opens with the title, the text and a danger yes",
    h.opened === 1 && h.title === "Delete map" && !!yes && /danger/.test(yes.className) && txt(h.body).includes("Delete it?"), h.title);
  yes.click();
  check("ask: yes answers true and closes the dialog", (await p) === true && h.body === null);
}
{
  const h = host();
  const p = ASK.ask(h.ctx, { text: "Sure?" });
  h.btn("no").click();
  check("ask: no answers false", (await p) === false);
}
{
  const h = host();
  const p = ASK.ask(h.ctx, { text: "Sure?" });
  h.ctx.actions.closeModal();   // Escape, a click outside, or another dialog over it
  check("ask: a dialog closed any other way answers false", (await p) === false);
}
{
  const h = host();
  const p = ASK.askText(h.ctx, { title: "Name", value: "  Keys  " });
  h.btn("yes").click();
  check("ask: askText answers the trimmed text, and Cancel answers null",
    (await p) === "Keys" && await (async () => { const q = ASK.askText(h.ctx, {}); h.btn("no").click(); return (await q) === null; })());
}
// With no panel dialog (the sidebar Atlas, a wall screen, the WLED workbench): the box over the page (overlayAsk), the
// one that lights_map.js confirmAsk opens for an unlock and the alarm's code (T0389).
{
  const box = () => document.body.querySelector("[data-ask-box]");
  const pick = (which) => box() && box().querySelector(`[data-ask="${which}"]`);
  const p = ASK.ask({}, { text: "Delete preset 3?", yes: "Delete", danger: true });
  const b = box();
  check("ask: with no panel dialog, a box over the page asks, labelled by its question",
    !!b && b.getAttribute("role") === "alertdialog" && b.getAttribute("aria-label") === "Delete preset 3?"
      && txt(pick("yes")) === "Delete" && !!pick("no"), b && txt(b));
  pick("yes").click();
  check("ask: the box answers true for yes, and goes", (await p) === true && box() === null);
  const q = ASK.ask(null, { text: "Sure?" });
  pick("no").click();
  check("ask: the box answers false for Cancel", (await q) === false && box() === null);
  const r = ASK.askText({}, { text: "New name", value: "  Porch  " });
  check("ask: the box's field holds the value given", pick("text") && pick("text").value === "  Porch  ");
  pick("yes").click();
  check("ask: askText in the box answers the trimmed text", (await r) === "Porch");
  const s = ASK.tell({}, { text: "Saved" });
  check("ask: tell in the box has one button", !!pick("yes") && !pick("no"));
  pick("yes").click();
  check("ask: tell in the box resolves once it closes", (await s) === undefined && box() === null);
  // The alarm's code: yes does nothing until a code is typed, and the field is empty again once the box closes.
  const c = ASK.overlayAsk({ title: "Disarm house?", yes: "Disarm", field: { type: "password", need: true } });
  const f = pick("text");
  pick("yes").click();
  check("ask: a needed field keeps the box open while it is empty", !!box());
  f.value = "1234";
  pick("yes").click();
  check("ask: the box answers the code typed, and keeps no copy of it", (await c) === "1234" && f.value === "" && box() === null);
}

// ── calpoints ────────────────────────────────────────────────────────────────
// Calibration's points list (views/cal_points.js): a pinned device's automatic copies are one row (T0389).
{
  const CP = await import(pathToFileURL(VIEWS + "cal_points.js").href);
  const auto = (dev, at, n = 3) => ({ id: `${dev}-${at}`, label: `[auto] ${dev}`, device_id: dev, collected_at: at, room: "Office",
    floor_id: "up", scanner_readings: Array.from({ length: n }, (_, i) => ({ source: `r${i}` })) });
  const pts = [
    { id: "own1", label: "By the desk", room: "Office", collected_at: "2026-12-01T10:00:00+00:00", scanner_readings: [{}, {}] },
    auto("ble:AA", "2026-12-15T19:00:00+00:00"), auto("ble:AA", "2026-12-15T19:10:00+00:00", 9), auto("ble:BB", "2026-12-15T19:05:00+00:00"),
    { id: "rob1", label: "[robot] run 3 stop 1", collected_at: "2026-12-02T10:00:00+00:00" },
  ];
  const rows = CP.groupCalPoints(pts);
  check("calpoints: copies of one device are one row, every other point its own",
    rows.map(r => `${r.kind}:${r.key || r.pts[0].id}:${r.pts.length}`).join() === "own:own1:1,auto:ble:AA:2,auto:ble:BB:1,own:rob1:1",
    rows.map(r => `${r.kind}:${r.key || r.pts[0].id}:${r.pts.length}`));
  const aa = rows[1];
  check("calpoints: a row's newest time, newest point, receivers and stored label",
    CP.newestOf(aa) === Date.parse("2026-12-15T19:10:00+00:00") && CP.lastOf(aa).id === "ble:AA-2026-12-15T19:10:00+00:00"
    && CP.receiversOf(aa) === 9 && CP.storedLabel(aa) === "ble:AA" && CP.newestOf({ pts: [{}] }) === null,
    [CP.newestOf(aa), CP.lastOf(aa).id, CP.receiversOf(aa), CP.storedLabel(aa)]);
}

console.log(JSON.stringify({ cases, failures }));
