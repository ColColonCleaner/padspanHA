// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The help texts when the panel's language helper fails to load (help_content.js), RUN (T0389): a load hook makes
// views/i18n.js throw as it loads; help_content.js still loads, its texts are the English ones it is written in, and
// helpNote() says nothing (no "machine-translated" line under English help).
//
// usage: help_fallback.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import * as nodeModule from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: help_fallback.mjs <www/padspan-ha dir>"); process.exit(2); }
const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

try {
  if (typeof nodeModule.registerHooks !== "function") throw new Error(`node ${process.version} has no module.registerHooks`);
  let refused = 0;
  nodeModule.registerHooks({ load(url, context, nextLoad) {
    if (/\/views\/i18n\.js(\?|$)/.test(url)) { refused++; return { format: "module", source: "throw new Error('i18n.js failed to load');", shortCircuit: true }; }
    return nextLoad(url, context);
  } });
  const H = await import(pathToFileURL(join(WWW, "help_content.js")).href);
  // The English the file is written in: each title as it stands in the source.
  const src = readFileSync(join(WWW, "help_content.js"), "utf-8");
  const titles = Object.values(H.HELP || {}).map(h => h && h.title).filter(Boolean);
  check("fallback: the help loads though i18n.js failed", [refused > 0, titles.length > 10], [true, true]);
  check("fallback: every title is the English one written in the file",
    // A title is in the source as written, or with its non-ASCII characters written as \uXXXX escapes.
    titles.filter(tl => !src.includes(tl)
      && !src.includes(tl.replace(/[^\x00-\x7f]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0")))).slice(0, 3), []);
  check("fallback: no translation note under English help", H.helpNote(), "");
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
