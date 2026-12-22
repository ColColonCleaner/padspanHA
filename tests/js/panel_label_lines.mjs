// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Where the device dialog's label lines show (panel.js _labelLines), RUN: lifted from the shipped panel.js with its
// wallScreen. Never on a wall screen (?kiosk=1, or a full-screen window untouched for two minutes), never in a Basic
// list, and everywhere else; each line takes the panel's own requests (T0389). tests/js/label_lines.mjs runs the
// lines themselves (views/device_name.js labelLines).
//
// usage: panel_label_lines.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: panel_label_lines.mjs <www/padspan-ha dir>"); process.exit(2); }

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
// wallScreen lives in views/wall_mode.js, which the panel imports: its text is read from there.
const wallSrc = readFileSync(join(WWW, "views", "wall_mode.js"), "utf-8").replace(/\r\n/g, "\n");
const block = (head, from = head.startsWith("function ") ? wallSrc : src) => {
  const src = from;
  const a = src.indexOf(head);
  if (a < 0) throw new Error(`panel.js has no ${head.trim()}`);
  let depth = 0;
  for (let j = src.indexOf("{", a); j < src.length; j++) {
    if (src[j] === "{") depth++;
    else if (src[j] === "}" && !--depth) return src.slice(a, j + 1);
  }
  throw new Error(`unbalanced braces in ${head.trim()}`);
};

try {
  let idle = false;
  const given = [];
  const DEVICE_NAME = { labelLines: (el, obj, opts) => { given.push(opts); return "lines"; } };
  const L = new Function("DEVICE_NAME", "el", "untouchedFor", `${block("function wallScreen(")}\nreturn class L {${block("  _labelLines(obj, where, after){")}}`)
    (DEVICE_NAME, () => null, () => idle);
  const lines = ({ kiosk = false, full = false, untouched = false, complexity = "advanced", where = "detail" }) => {
    Object.assign(globalThis, { innerWidth: full ? 1920 : 1280, innerHeight: full ? 1080 : 900, screen: { width: 1920, height: 1080 } });
    idle = untouched;
    const p = new L();
    p.state = { kioskMode: kiosk, complexity };
    return p._labelLines({ key: "k" }, where, null);
  };
  check("lines: never on a ?kiosk=1 wall", lines({ kiosk: true }), null);
  check("lines: never on a full-screen window left untouched two minutes", lines({ full: true, untouched: true }), null);
  check("lines: shown on a full-screen window in use", lines({ full: true }), "lines");
  check("lines: never in a Basic list, shown in a Basic dialog", [lines({ complexity: "basic", where: "list" }), lines({ complexity: "basic" })], [null, "lines"]);
  check("lines: shown in an Advanced list", lines({ where: "list" }), "lines");
  check("lines: each line takes the panel's own requests", ["wsCall", "toast", "errorText", "showHelp", "after"].every((k) => typeof given[0][k] === "function"), true);
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
