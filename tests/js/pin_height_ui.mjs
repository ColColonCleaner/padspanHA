// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// A pinned beacon's height row (views/pin_height_ui.js), run under the DOM shim with a fake server that keeps what
// padspan_ha/fabric_beacon_height_set sends. Prints one JSON line: { cases: {name: bool}, failures: [...] }.
// Usage: node tests/js/pin_height_ui.mjs <repo root>
import { pathToFileURL } from "node:url";

const ROOT = process.argv[2];
const { install, flush } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
const PH = await import(pathToFileURL(ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/pin_height_ui.js").href);

const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const sent = [];
const ctx = {
  state: { model: { beacon_positions_m: { "ble:AA": { x_m: 1, y_m: 2, floor_id: "main" } } } },
  helpers: { errorText: (e) => String(e) },
  actions: {
    wsCall: async (type, msg) => {
      sent.push([type, msg]);
      if (type === "padspan_ha/fabric_beacon_height_set") return { ok: true, heights: { [msg.key]: msg.z_m } };
      throw new Error("unknown " + type);
    },
  },
};
const button = (n, label) => n.querySelectorAll("button").find(b => b.textContent === label);

const row = PH.heightRow(ctx, "ble:AA");
check("row: with no height it says the beacon counts as a carried device",
  row.textContent.includes("not set, so it counts as a carried device") && button(row, "Clear").hidden === true, row.textContent);
const input = row.querySelector("input");
input.value = "12";
button(row, "Set").click();
await flush();
check("row: a height out of range is refused, and nothing is sent", row.textContent.includes("A height is between 0 and 10 m.") && !sent.length);
input.value = "0.4";
input.dispatchEvent(new Event("input"));
const again = PH.heightRow(ctx, "ble:AA");
check("row: drawn again before Set, a typed value stays", again.querySelector("input").value === "0.4", again.querySelector("input").value);
button(row, "Set").click();
await flush();
check("row: Set sends the height and keeps it on the pin",
  sent.length === 1 && sent[0][1].key === "ble:AA" && sent[0][1].z_m === 0.4 && ctx.state.model.beacon_positions_m["ble:AA"].z_m === 0.4
  && row.textContent.includes("Height above its floor: 0.4 m"), { sent, text: row.textContent });
const after = PH.heightRow(ctx, "ble:AA");
check("row: drawn again after Set, the box holds the kept height", after.querySelector("input").value === "0.4" && !button(after, "Clear").hidden);
button(row, "Clear").click();
await flush();
check("row: Clear sends null and the beacon counts as a carried device again",
  sent[1][1].z_m === null && ctx.state.model.beacon_positions_m["ble:AA"].z_m === null && row.textContent.includes("not set"));

console.log(JSON.stringify({ cases, failures }));
