// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The panel's parts for each device's own strength at 1m (views/tx_strength_ui.js), run under the DOM shim with a
// fake server that keeps what the commands send: a device's row (Set, Clear, a value out of range, From its pin) and
// the type table (each type's amount, Set and Reset). Prints one JSON line: { cases: {name: bool}, failures: [...] }.
// Usage: node tests/js/tx_strength_ui.mjs <repo root>
import { pathToFileURL } from "node:url";

const ROOT = process.argv[2];
const { install, flush } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
const TXS = await import(pathToFileURL(ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/tx_strength_ui.js").href);

const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };

const DEFAULTS = { apple: 6, tile: 2, itag: -4, nut: -6, flora: -4, exposure: -6 };
const server = { devices: {}, types: {} };
const sent = [];
const state = () => ({ devices: { ...server.devices }, types: { ...DEFAULTS, ...server.types }, type_defaults: DEFAULTS,
                       types_set: Object.keys(server.types).sort() });
const ctx = {
  state: {},
  helpers: { errorText: (e) => String(e) },
  actions: {
    wsCall: async (type, msg) => {
      sent.push([type, msg]);
      if (type === "padspan_ha/tx_strength_get") return state();
      if (type === "padspan_ha/tx_strength_device_set") {
        if (msg.rssi_1m === null) delete server.devices[msg.key]; else server.devices[msg.key] = msg.rssi_1m;
        return state();
      }
      if (type === "padspan_ha/tx_strength_type_set") {
        if (msg.amount_db === null) delete server.types[msg.device_type]; else server.types[msg.device_type] = msg.amount_db;
        return state();
      }
      if (type === "padspan_ha/tx_strength_from_pin") return { rssi_1m: -64.5, why: null, receivers: 5 };
      throw new Error("unknown " + type);
    },
  },
};
const all = (n, sel) => n.querySelectorAll(sel);
const button = (n, label) => all(n, "button").find(b => b.textContent === label);
const words = (n) => n.textContent;

// A device's row, pinned.
const row = TXS.strengthRow(ctx, "ble:AA", { pinned: true });
await flush();
check("row: before a value, it says where the strength comes from",
  words(row).includes("Strength at 1m: from its advert, its type or the house") && button(row, "Clear").hidden === true, words(row));
const input = row.querySelector("input");
input.value = "-5";
button(row, "Set").click();
await flush();
check("row: a value out of range is refused, and nothing is sent",
  words(row).includes("A strength at 1m is between -100 and -20 dBm.") && !sent.some(([t]) => t === "padspan_ha/tx_strength_device_set"));
button(row, "From its pin").click();
await flush();
check("row: From its pin fills the box and says to press Set; nothing is kept yet",
  input.value === "-64.5" && words(row).includes("press Set to keep it") && server.devices["ble:AA"] === undefined, { v: input.value });
// The page draws the row again at its next update (Beacon Tune follows every poll): the value worked out and not
// yet kept stays in the box, with its note (the operator's report of 2026-12-16: it showed -59 again).
const again = TXS.strengthRow(ctx, "ble:AA", { pinned: true });
check("row: drawn again before Set, the worked-out value and its note stay",
  again.querySelector("input").value === "-64.5" && words(again).includes("press Set to keep it"),
  { v: again.querySelector("input").value });
button(row, "Set").click();
await flush();
const afterSet = TXS.strengthRow(ctx, "ble:AA", { pinned: true });
check("row: drawn again after Set, the box holds the kept value, never a placeholder",
  afterSet.querySelector("input").value === "-64.5" && afterSet.querySelector("input").getAttribute("placeholder") === "dBm"
  && !words(afterSet).includes("press Set to keep it"), { v: afterSet.querySelector("input").value });
check("row: Set keeps the value, and the row says so",
  server.devices["ble:AA"] === -64.5 && words(row).includes("Strength at 1m: -64.5 dBm, set for this device") && !button(row, "Clear").hidden,
  words(row));
button(row, "Clear").click();
await flush();
check("row: Clear removes it", server.devices["ble:AA"] === undefined && button(row, "Clear").hidden === true);
check("row: drawn again after Clear, the box is empty", TXS.strengthRow(ctx, "ble:AA", { pinned: true }).querySelector("input").value === "");
const plain = TXS.strengthRow(ctx, "ble:BB");
check("row: a device that is not pinned has no From its pin", !button(plain, "From its pin"));

// The type table.
const table = TXS.typeTable(ctx);
await flush();
const typeRows = all(table, "[data-tx-type]");
check("types: one row each, with its default", typeRows.length === 6
  && typeRows.find(r => r.getAttribute("data-tx-type") === "tile").querySelector("input").value === "2", typeRows.length);
const nut = () => all(table, "[data-tx-type]").find(r => r.getAttribute("data-tx-type") === "nut");
nut().querySelector("input").value = "-2";
button(nut(), "Set").click();
await flush();
check("types: Set keeps the owner's amount and shows the default beside it",
  server.types.nut === -2 && words(nut()).includes("set; default -6 dB") && !!button(nut(), "Reset"), words(nut()));
button(nut(), "Reset").click();
await flush();
check("types: Reset gives back the default", server.types.nut === undefined && nut().querySelector("input").value === "-6"
  && !button(nut(), "Reset"));

console.log(JSON.stringify({ cases, failures }));
