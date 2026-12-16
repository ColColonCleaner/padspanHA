// Bluetooth page: the Search box (T0389).
//
//   focus      each key rebuilds the page; the new Search box takes the focus and the cursor back
//   receivers  on the Receivers tab, a search keeps the receivers that match or that hear a match
//   devices    the selected receiver's device list holds only the devices that match
//   hold       Find the one in your hand still reads every device, whatever the search
//   empty      a search that matches no device here says so
//
// usage: bt_search.mjs <repo root>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { pathToFileURL } from "node:url";
const ROOT = process.argv[2];
const { install } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
const BT = await import(pathToFileURL(ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/bluetooth.js").href);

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
const esc = (s) => String(s ?? "");

// ── focus: keepTyping hands the focus and the cursor to the rebuilt box ──────
if (typeof BT.keepTyping !== "function") {
  check("focus: the rebuilt Search box takes the focus and the cursor back", false, "bluetooth.js exports no keepTyping");
} else {
  const focused = [];
  const next = { focus: () => focused.push("focus"), setSelectionRange: (a, b) => focused.push(`range ${a} ${b}`) };
  const root = { querySelector: (sel) => (sel === '[data-keep-focus="search"]' ? next : null) };
  const box = { getRootNode: () => root, selectionStart: 4, selectionEnd: 4 };
  let rendered = 0;
  BT.keepTyping({ target: box }, "search", () => { rendered++; });
  check("focus: the rebuilt Search box takes the focus and the cursor back",
        rendered === 1 && focused.join("|") === "focus|range 4 4", { rendered, focused });
  const stays = [];
  const same = { getRootNode: () => ({ querySelector: () => same }), selectionStart: 1, selectionEnd: 1, focus: () => stays.push("focus") };
  BT.keepTyping({ target: same }, "search", () => {});
  check("focus: a box that was not replaced is left alone", stays.length === 0, stays);
}

// ── the Receivers tab, drawn ──────────────────────────────────────────────────
const TAG = "48:87:2D:9E:6F:0D";
const ads = [
  { address: TAG, source: "office", rssi: -60, age_s: 1, name: "CP28-6F0D" },
  { address: "C9:8C:57:A6:1E:8D", source: "office", rssi: -35, age_s: 1, name: "C9:8C:57:A6:1E:8D" },
  { address: "DE:89:6B:48:B1:A4", source: "kitchen", rssi: -39, age_s: 1, name: "DE:89:6B:48:B1:A4" },
];
const objects = [
  { key: "ble:C9:8C:57:A6:1E:8D", address: "C9:8C:57:A6:1E:8D", user_label: "Climate - Office 1", best_name: "Climate - Office 1", kind: "ble" },
  { key: "ble:DE:89:6B:48:B1:A4", address: "DE:89:6B:48:B1:A4", user_label: "Climate - Guest Bedroom", best_name: "Climate - Guest Bedroom", kind: "ble" },
];
function draw(filter, hold) {
  const recorder = () => new Proxy(() => document.createElement("span"), { get: (t, k) => k === "then" ? undefined : recorder() });
  const state = { btTab: "scanners", _scannerSel: "office", btFilter: filter, dataMode: "live", settings: {}, _holdNear: hold || null,
    live: { snapshot: { ble: { radios: [
      { source: "office", name: "lva-office (80:30:49:CD:E3:3A)", display_name: "LKiosk - Office", area_name: "Office" },
      { source: "kitchen", name: "lva-kitchen (94:08:53:2A:F6:40)", display_name: "LKiosk - Kitchen", area_name: "Kitchen" },
      { source: "hall", name: "hci0", display_name: "hci0", area_name: "Hallway" }],
      advertisements: ads, diag: { ok: true, errors: [] } }, objects: { list: objects } } } };
  const helpers = new Proxy({ el, esc, helpBtn: () => el("button", {}, "?"), radioShortId: s => s, isScanner: () => false, roomColor: () => "#fff" }, { get: (t, k) => k in t ? t[k] : recorder() });
  const actions = new Proxy({ followedHas: () => false, showObjectDetail: () => {}, tagObjectPrompt: () => {}, renderRooms: () => {} }, { get: (t, k) => k in t ? t[k] : recorder() });
  const ctx = { hass: { states: {} }, state, helpers, actions, toast: () => {} };
  const node = BT.render(ctx);
  const ser = (n) => { if (!n) return ""; let out = (n._html || "") + (n._text || "") + " " + Object.entries(n.attributes || n._attrs || {}).map(([k,v]) => k+"="+v).join(" "); for (const c of (n.children || n.childNodes || [])) out += " " + ser(c); return out; };
  return ser(node);
}

try {
  const all = draw("");
  check("receivers: with no search, every receiver and every device here shows",
        /LKiosk - Office/.test(all) && /LKiosk - Kitchen/.test(all) && /hci0/.test(all) && /Climate - Office 1/.test(all) && /CP28-6F0D/.test(all),
        all.slice(0, 600));
  const tag = draw("2d:9e:6f:0d");
  check("receivers: an address keeps only the receivers that hear it",
        /LKiosk - Office/.test(tag) && !/LKiosk - Kitchen/.test(tag) && !/Hallway/.test(tag) && /1 of 3 receivers match the search/.test(tag), tag.slice(0, 800));
  check("devices: the selected receiver lists only the matching device",
        /CP28-6F0D/.test(tag) && !/Climate - Office 1/.test(tag), tag.slice(0, 800));
  const byName = draw("guest bedroom");
  check("receivers: a device name keeps the receiver that hears that device",
        /LKiosk - Kitchen/.test(byName) && !/Hallway/.test(byName), byName.slice(0, 800));
  check("empty: a receiver with no matching device says so",
        /No device here matches the search/.test(byName), byName.slice(0, 800));
  const own = draw("hallway");
  check("receivers: a receiver's own area matches", /hci0/.test(own) && !/LKiosk - Kitchen/.test(own), own.slice(0, 800));
  const held = draw("2d:9e:6f:0d", { src: "office", at: Date.now() - 25000, base: { "C9:8C:57:A6:1E:8D": -80 } });
  check("hold: Find the one in your hand still lists a device that the search hides",
        /\d+ devices? got louder/.test(held) && /Climate - Office 1/.test(held), held.slice(held.indexOf("Listening"), held.indexOf("Listening") + 400));
} catch (e) {
  failures.push({ name: "render", detail: String(e && e.stack || e).slice(0, 900) });
}

// ── baseline: Start reads the snapshot at the click, not the page as drawn ──
try {
  const recorder = () => new Proxy(() => document.createElement("span"), { get: (t, k) => k === "then" ? undefined : recorder() });
  const adsA = [{ address: "AA:00:00:00:00:01", source: "kit", rssi: -80, age_s: 1 }, { address: "AA:00:00:00:00:02", source: "kit", rssi: -75, age_s: 1 }];
  const adsB = [{ address: "AA:00:00:00:00:01", source: "kit", rssi: -55, age_s: 1 }, { address: "AA:00:00:00:00:02", source: "kit", rssi: -50, age_s: 1 },
                { address: "AA:00:00:00:00:03", source: "kit", rssi: -52, age_s: 1 }];
  const state = { btTab: "scanners", _scannerSel: "kit", btFilter: "", dataMode: "live", settings: {}, _holdNear: null,
    live: { snapshot: { ble: { radios: [{ source: "kit", name: "kit", display_name: "Kitchen" }], advertisements: adsA, diag: { ok: true, errors: [] } }, objects: { list: [] } } } };
  const helpers = new Proxy({ el, esc, helpBtn: () => el("button", {}, "?"), radioShortId: s => s, isScanner: () => false, roomColor: () => "#fff" }, { get: (t, k) => k in t ? t[k] : recorder() });
  const actions = new Proxy({ followedHas: () => false, renderRooms: () => {} }, { get: (t, k) => k in t ? t[k] : recorder() });
  const ctx = { hass: { states: {} }, state, helpers, actions, toast: () => {} };
  const all = (n, out = []) => { out.push(n); for (const c of (n.children || n.childNodes || [])) all(c, out); return out; };
  const old = BT.render(ctx);
  // A poll brings a new snapshot, and the page is not drawn again before the click.
  state.live.snapshot = { ...state.live.snapshot, ble: { ...state.live.snapshot.ble, advertisements: adsB } };
  const start = all(old).find(n => n.localName === "button" && (n._text || n.textContent || "") === "Start");
  if (start) start.click();
  const base = (state._holdNear && state._holdNear.base) || {};
  check("baseline: Start takes the snapshot at the click", base["AA:00:00:00:00:01"] === -55 && base["AA:00:00:00:00:03"] === -52, base);
  const ser = (n) => { if (!n) return ""; let out = (n._html || "") + (n._text || "") + " "; for (const c of (n.children || n.childNodes || [])) out += " " + ser(c); return out; };
  state._holdNear.at = Date.now() - 1000;
  const after = ser(BT.render(ctx));
  check("baseline: right after Start, nothing is listed as louder", /Listening/.test(after) && /nothing yet/.test(after) && !/got louder/.test(after), after.slice(0, 600));
} catch (e) {
  failures.push({ name: "baseline", detail: String(e && e.stack || e).slice(0, 900) });
}

console.log(JSON.stringify({ cases, failures }));
