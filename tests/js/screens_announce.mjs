// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// views/screens_client.js showAnnouncement, RUN (Projects T0389, a text check made a run): an automation's message
// over the whole page, as text only, cut to its lengths; nothing for an empty message; a tap closes it; a new one
// replaces the last.
//
// usage: screens_announce.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: screens_announce.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);
const SC = await import(pathToFileURL(join(WWW, "views", "screens_client.js")).href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};
const overlays = () => document.body.children.filter(n => n.getAttribute && n.getAttribute("role") === "alertdialog");
const texts = (n) => n._all().map(x => x.textContent).filter(Boolean);

const html = "<img src=x onerror=alert(1)><b>Dinner</b>";
const w = SC.showAnnouncement({ message: html, title: "T".repeat(80), chime: false }, document);
check("the message shows as the text it is, never as HTML",
  [overlays().length, texts(w).includes(html), w._all().some(x => typeof x.innerHTML === "string" && x.innerHTML.length > 0)],
  [1, true, false]);
check("the title is cut to 60 characters", texts(w).includes("T".repeat(60)), true);
SC.closeAnnouncement();
const long = SC.showAnnouncement({ message: "m".repeat(400), chime: false }, document);
check("the message is cut to 300 characters", texts(long).includes("m".repeat(300)) && !texts(long).includes("m".repeat(301)), true);
const second = SC.showAnnouncement({ message: "Second", chime: false }, document);
check("a new message replaces the last", [overlays().length, overlays()[0] === second], [1, true]);
second.dispatchEvent({ type: "click" });
check("a tap closes it", overlays().length, 0);
check("an empty message shows nothing", [SC.showAnnouncement({ message: "" }, document), overlays().length], [null, 0]);

console.log(JSON.stringify({ cases, failures }));
