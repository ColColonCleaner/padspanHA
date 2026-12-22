// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// views/parts.js, RUN: a page as a set of parts, each drawn again on its own (Projects T0389 Plan step 6).
//
// usage: parts.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: parts.mjs <www/padspan-ha dir>"); process.exit(2); }
const P = await import(pathToFileURL(join(WWW, "views", "parts.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

// A page: a root with listeners, parts inside it, and one shadow root whose activeElement a case sets.
function page() {
  const shadow = { activeElement: null };
  const listeners = {};
  const kids = [];
  const node = (tag = "DIV", type = "") => {
    const n = { tagName: tag, type, kids: [], getRootNode: () => shadow,
      contains(x) { return x === this || this.kids.some(k => k === x || (k.contains && k.contains(x))); } };
    return n;
  };
  const root = node();
  root.isConnected = true;
  root.addEventListener = (ev, fn) => { (listeners[ev] = listeners[ev] || []).push(fn); };
  const fire = (ev) => (listeners[ev] || []).forEach(fn => fn());
  return { shadow, root, node, fire, kids };
}

{
  const pg = page();
  const a = pg.node(), b = pg.node();
  const log = [];
  let data = "x";
  const update = P.livePage({ root: pg.root, parts: [
    { name: "a", node: a, draw: () => log.push("a") },
    { name: "b", node: b, sig: () => data, draw: () => log.push("b") },
  ] });
  check("a part with no sig is drawn at each update", update(), ["a"]);
  data = "y";
  check("a part with a sig is drawn when its data changed", update(), ["a", "b"]);
  check("and not again while it stays the same", update(), ["a"]);
  pg.root.isConnected = false;
  check("a page that left the document draws nothing", [update(), log.length], [null, 4]);
}

{
  const pg = page();
  const log = [];
  let held = true, afterRuns = 0;
  const update = P.livePage({ root: pg.root, hold: () => held, after: () => { afterRuns++; },
    parts: [{ name: "a", node: pg.node(), draw: () => log.push("a") }] });
  check("hold() holds every part back, and after() still runs", [update(), afterRuns], [[], 1]);
  held = false;
  check("once hold() lets go, the parts are drawn", update(), ["a"]);
}

{
  const pg = page();
  let t = 1000;
  const press = P.pressGuard(pg.root, { now: () => t });
  const update = P.livePage({ root: pg.root, press, parts: [{ name: "a", node: pg.node(), draw: () => {} }] });
  pg.fire("pointerdown");
  check("a held press holds every part back", update(), []);
  pg.fire("pointerup");
  check("a released press holds nothing", update(), ["a"]);
  pg.fire("pointerdown");
  t += 10001;
  check("a press counts for 10 s at most", update(), ["a"]);
  pg.fire("pointerdown");
  pg.fire("pointercancel");
  check("a cancelled press holds nothing", update(), ["a"]);
}

{
  const pg = page();
  const a = pg.node(), b = pg.node();
  const field = pg.node("INPUT", "text"), box = pg.node("INPUT", "checkbox"), list = pg.node("SELECT"), btn = pg.node("BUTTON");
  a.kids.push(field, box, list, btn);
  const update = P.livePage({ root: pg.root, parts: [
    { name: "a", node: a, draw: () => {} }, { name: "b", node: b, draw: () => {} }] });
  pg.shadow.activeElement = field;
  check("a focused text field keeps its own part, and only that one", update(), ["b"]);
  pg.shadow.activeElement = list;
  check("a focused select keeps its own part", update(), ["b"]);
  pg.shadow.activeElement = box;
  check("a focused checkbox holds nothing back", update(), ["a", "b"]);
  pg.shadow.activeElement = btn;
  check("a focused button holds nothing back", update(), ["a", "b"]);
  check("typingIn: no part, no focus", [P.typingIn(null), P.typingIn(b)], [false, false]);
}

{
  // A part built after the page registers: its node is a function, read at each update.
  const pg = page();
  let late = null;
  const update = P.livePage({ root: pg.root, parts: [{ name: "late", node: () => late, draw: () => {} }] });
  check("a part whose node does not exist yet is drawn", update(), ["late"]);
  late = pg.node();
  const field = pg.node("INPUT", "text");
  late.kids.push(field);
  pg.shadow.activeElement = field;
  check("once built, its focused field keeps it", update(), []);
}

{
  const ctx = { state: {} };
  const fn = () => 1;
  P.registerLive(ctx, "calibration", fn);
  check("registerLive sets the poll's hook", [ctx.state._liveParts.view, ctx.state._liveParts.update === fn], ["calibration", true]);
}

{
  const pg = page();
  const order = [];
  const update = P.livePage({ root: pg.root, before: () => order.push("before"), after: () => order.push("after"),
    parts: [{ name: "a", node: pg.node(), draw: () => order.push("a") }] });
  update();
  check("before() reads the data first, after() runs last", order, ["before", "a", "after"]);
}

{
  // part(build): a part that draws itself again in place, in a page built on the shared DOM shim.
  const { install } = await import(pathToFileURL(join(WWW, "..", "..", "..", "..", "tests", "js", "dom_shim.mjs")).href);
  install(globalThis);
  let n = 0;
  const p = P.part(() => { const d = document.createElement("div"); d.textContent = `draw ${++n}`; return d; });
  const page = document.createElement("section");
  const before = document.createElement("p"), after = document.createElement("p");
  page.appendChild(before); page.appendChild(p.node); page.appendChild(after);
  const first = p.node;
  p.redraw();
  check("a part's redraw puts its new node where the old one stood",
    [page.children.length, page.children[0] === before, page.children[1] === p.node, page.children[2] === after,
     p.node !== first, p.node.textContent], [3, true, true, true, true, "draw 2"]);
  check("the old node left the page", page.children.includes(first), false);
  const loose = P.part(() => document.createElement("div"));
  const was = loose.node;
  loose.redraw();
  check("a part in no parent only takes its new node", loose.node !== was, true);
}

console.log(JSON.stringify({ cases, failures }));
