// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The Overview's one card slot (panel.js), RUN (T0389): lifted from the shipped panel.js and run on a small host.
//   order   the slot shows the first card that is due, in its order: the trial's end, the launch price, the Pro
//           invite, the tester card, the free house, the add-on sale, the AI wizard, the trial's milestone, OS 2
//           Local for Control4
//   last    with none of them due, a feature tip; with no tip either, the accuracy tips, never beside another card
//   hold    the Pro invite and the tester card each hold the slot for the page load, and wait while another holds it
//
// usage: overview_card_slot.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: overview_card_slot.mjs <www/padspan-ha dir>"); process.exit(2); }

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) { failures.push(name); cases[name] = `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`; }
  else if (!(name in cases)) cases[name] = "ok";
};

const src = readFileSync(join(WWW, "panel.js"), "utf8").replace(/\r\n/g, "\n");
const cut = (head, tail) => {
  const a = src.indexOf(head), b = a < 0 ? -1 : src.indexOf(tail, a);
  if (a < 0 || b < 0) throw new Error(`panel.js has no ${head.trim().slice(0, 60)}`);
  return src.slice(a, b + tail.length);
};

const ORDER = ["_trialEndCard", "_launchPriceCard", "_proInviteOverviewCard", "_testerOverviewCard", "_freeHouseCard",
  "_addonSaleCard", "_aiWizardOverviewCard", "_trialMilestoneCard", "_c4localOverviewCard"];

try {
  // The slot itself: from the chain to the accuracy tips' line.
  const slot = new Function("frag", "_hasPositioned",
    cut("const _ms = this._trialEndCard()", "if (_tips) frag.appendChild(_tips); }"));
  const run = (due, { tip = false, tips = true } = {}) => {
    const shown = [], asked = [];
    const host = {};
    for (const m of ORDER) host[m] = () => { asked.push(m); return due.includes(m) ? m : null; };
    host._featureTipCard = () => { asked.push("tip"); return tip ? "tip" : null; };
    host._accuracyTipsCard = () => { asked.push("tips"); return tips ? "tips" : null; };
    slot.call(host, { appendChild: (n) => shown.push(n) }, true);
    return { shown, asked };
  };
  // Each card wins over every card after it.
  for (let i = 0; i < ORDER.length; i++) check("order", [ORDER[i], run(ORDER.slice(i)).shown], [ORDER[i], [ORDER[i]]]);
  // None due: a feature tip; no tip: the accuracy tips; a card up: neither, and the tips not even asked.
  check("last", run([], { tip: true }).shown, ["tip"]);
  check("last", run([]).shown, ["tips"]);
  const busy = run(["_addonSaleCard"]);
  check("last", [busy.shown, busy.asked.includes("tips"), busy.asked.includes("tip")], [["_addonSaleCard"], false, false]);

  // The Pro invite and the tester card hold the slot.
  const Host = new Function("PRO_INVITE", "el", `return class Host {${cut("  _proInviteOverviewCard(){", "\n  }\n")}${cut("  _testerOverviewCard(positioned){", "\n  }\n")}}`);
  const PRO_INVITE = {
    inviteDue: () => true, testerCardDue: () => true,
    inviteHostFromCtx: () => ({}), inviteCard: () => "invite", testerCard: () => "tester",
  };
  const make = () => {
    const H = Host(PRO_INVITE, () => ({}));
    const p = new H();
    p.state = { settings: {} };
    p._proOffersAllowed = () => true;
    p._ctx = () => ({});
    p._scheduleRender = () => {};
    p._telemetryEvent = () => {};
    p._callWS = () => Promise.resolve({});
    return p;
  };
  for (const [m, card] of [["_proInviteOverviewCard", "invite"], ["_testerOverviewCard", "tester"]]) {
    const p = make();
    check("hold", [m, p[m](true), p._overviewCardShown === true], [m, card, true]);
    check("hold", [m, "again on the same page", p[m](true)], [m, "again on the same page", card]);
    const q = make();
    q._overviewCardShown = true;   // another card holds the slot this page load
    check("hold", [m, "waits", q[m](true)], [m, "waits", null]);
  }
  // One card per page load: the invite shown, the tester card waits.
  const p = make();
  check("hold", [p._proInviteOverviewCard(), p._testerOverviewCard(true)], ["invite", null]);
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
