// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Enhanced security's refusal in the panel (panel.js _callWS, _toast), RUN: lifted from the shipped panel.js. A change
// refused with admin_only shows the server's sentence as a plain message, the error still reaches the view, and the
// view's own error toast that follows within 4.5 s does not cover the sentence; after that, and for any other error,
// an error toast shows as ever (T0389).
//
// usage: admin_refusal.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: admin_refusal.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
const method = (head) => {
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
  const P = new Function("t", `return class P {${method("  async _callWS(payload){")}\n${method("  _toast(msg, isErr=false){")}}`)((s) => s);
  let now = 1_000_000;
  const realNow = Date.now;
  Date.now = () => now;
  const panel = (error) => {
    const p = new P();
    const toast = document.createElement("div");
    toast.classList.add("hidden");
    p.$ = (sel) => (sel === "#toast" ? toast : null);
    p._wsCount = () => {}; p._logEvent = () => {}; p._forgetStoredNames = () => {};
    p._serverText = (s) => s;
    p._hass = { callWS: async () => { throw error; } };
    return { p, toast };
  };
  const shown = (toast) => [toast.textContent, toast.classList.contains("error"), toast.classList.contains("hidden")];

  {
    const { p, toast } = panel({ code: "admin_only", message: "Only an admin can change this while Enhanced security is on" });
    let reached = null;
    try { await p._callWS({ type: "padspan_ha/settings_set", theme: "day" }); } catch (e) { reached = e.code; }
    check("refusal: the server's sentence shows as a plain message, and the error reaches the view",
      [shown(toast), reached], [["Only an admin can change this while Enhanced security is on", false, false], "admin_only"]);
    now += 1000;
    p._toast("Save failed", true);
    check("refusal: the view's own error toast within 4.5 s does not cover it", shown(toast)[0], "Only an admin can change this while Enhanced security is on");
    now += 4000;
    p._toast("Save failed", true);
    check("refusal: after 4.5 s an error toast shows again", shown(toast), ["Save failed", true, false]);
  }
  {
    const { p, toast } = panel({ code: "not_found", message: "No such map" });
    try { await p._callWS({ type: "padspan_ha/maps_list" }); } catch (_) { /* the view's */ }
    p._toast("Load failed", true);
    check("refusal: any other error leaves the view's error toast as ever", shown(toast), ["Load failed", true, false]);
  }
  Date.now = realNow;
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
