// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Calibration → Beacon Tune's two lists, drawn by calibration.js render() on the dom shim (T0389):
// Placed Beacons sorts by the name each card shows, BLE Objects for Calibration leaves out what is
// placed, and each of its rows has Ignore device, which saves the key and takes the row away.
//
// usage: beacon_tune_lists.mjs <repo-root>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { pathToFileURL } from "node:url";

const ROOT = process.argv[2];
if (!ROOT) { console.error("usage: beacon_tune_lists.mjs <repo-root>"); process.exit(2); }
const { install, flush } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
// This harness's own additions to the shim's nodes, as other harnesses add theirs. isConnected: every parent up to
// the document still holds the node (the shim leaves parentNode set on a removed child). getRootNode: the topmost
// node, which holds activeElement as a shadow root does.
{
  const proto = Object.getPrototypeOf(document.createElement("div"));
  Object.defineProperty(proto, "isConnected", { configurable: true, get() {
    for (let n = this; n; n = n.parentNode) {
      const p = n.parentNode;
      if (!p) return n === document;
      if (!p.children.includes(n)) return false;
    }
    return false;
  } });
  proto.getRootNode = function () { let n = this; while (n.parentNode) n = n.parentNode; return n; };
}
const VIEWS = ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/";
const CAL = await import(pathToFileURL(VIEWS + "calibration.js").href);

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v;
    else if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  for (const c of Array.isArray(children) ? children : [children]) {
    if (c === null || c === undefined) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}

// A helper or action this harness does not name answers with a node, which both appendChild and a template take.
const any = (path) => new Proxy(() => document.createElement("span"), {
  get: (_t, k) => (k === "then" ? undefined : k === Symbol.toPrimitive ? () => "" : any(`${path}.${String(k)}`)),
});

const obj = (mac, name, extra = {}) => ({
  key: `BLE:${mac}`, address: mac, kind: "ble", best_name: name, name_source: "user", user_label: name,
  rssi: -60, sources: ["AA:01"], ...extra,
});

// The plan's placement: 10 m by 8 m from the origin, one world unit to the metre.
const PLACED_MODEL = { world_gauge: { m_per_unit: 1 },
  map_transforms: { m1: { origin_x_m: 0, origin_y_m: 0, scale_x_m: 10, scale_y_m: 8, rotation_rad: 0, shear_rad: 0 } } };

function tab({ placed, unplaced, excluded = [], settings = {}, receivers = [], receiverBeacons = [], labels = {},
  points = [], fabric = {} }) {
  const saved = [], deleted = [], toasts = [], dialogs = [];
  const state = {
    view: "calibration",
    _calib: { tab: "beacon", deviceId: null, mapId: null, duration: 15, collecting: false, readings: null },
    maps: { list: [{ id: "m1", name: "Main", floor_id: "main", updated: "1", width: 800, height: 600, receivers,
      beacons: placed.map((o, i) => ({ id: `b${i}`, key: o.key, label: labels[o.key] || "", x: 0.2 + 0.1 * i, y: 0.5 })) }] },
    live: { snapshot: { objects: { list: [...placed, ...unplaced], receiver_beacons: receiverBeacons },
      ble: { radios: receivers.map(r => ({ source: r.source, name: r.label })) } } },
    settings: { excluded_objects: excluded, ...settings },
    model: { floors: [{ id: "main", name: "Main", level: 0 }], ...PLACED_MODEL, beacon_positions_m: fabric },
    calibration: { points },
  };
  const ctx = {
    hass: { states: {}, user: { is_admin: true } },
    state,
    // No receivers among the devices, and no panel nameOf: device_name.js then names each from the live list.
    helpers: new Proxy({ el, errorText: (e) => String(e), helpBtn: () => el("button", {}, "?"),
      isScanner: () => false, nameOf: undefined },
      { get: (t, k) => (k in t ? t[k] : any(`helpers.${String(k)}`)) }),
    actions: new Proxy({
      settingsSet: async (patch) => { saved.push(patch); Object.assign(state.settings, patch); return {}; },
      followedHas: () => false,
      mapsRefreshQuiet: async () => {}, modelRefresh: async () => {},
      refreshSnapshot: async () => {}, wsCall: async () => ({}), callWS: async () => ({}),
      calibrationGet: async () => state.calibration, renderRooms: () => {},
      calibrationDeletePoint: async (id) => { deleted.push(id); },
      // The panel's dialog (views/ask.js): the question is recorded and answered yes.
      openModal: (title, body) => {
        dialogs.push(textOf(body));
        const find = (n) => (n.getAttribute && n.getAttribute("data-ask") === "yes" ? n : (n.children || []).map(find).find(Boolean));
        const yes = find(body);
        if (yes) Promise.resolve().then(() => yes.click());
      },
      closeModal: () => {},
    }, { get: (t, k) => (k in t ? t[k] : any(`actions.${String(k)}`)) }),
    toast: (msg) => { toasts.push(String(msg)); },
  };
  const root = CAL.render(ctx);
  return { root, saved, state, ctx, deleted, toasts, dialogs };
}

// The page's words in document order. The shim keeps innerHTML as a string and never parses it, so the text of
// such a node comes from its markup with the tags and entities taken out.
const unentity = (h) => String(h).replace(/&quot;/g, '"').replace(/&lt;/g, "<")
  .replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const unhtml = (h) => unentity(String(h).replace(/<[^>]*>/g, " "));
// A node given innerHTML and then appended children shows the markup first, then the children.
const textOf = (n) => {
  if (!n) return "";
  if (n._text) return n._text;
  return (n._html ? unhtml(n._html) + " " : "") + (n.children || []).map(textOf).join(" ");
};
const order = (text, names) => names.filter(nm => text.includes(nm)).sort((a, b) => text.indexOf(a) - text.indexOf(b));

// Placed in one order on the plan; the cards follow their names.
const washer = obj("AA:00:00:00:00:01", "Washing Machine");
const deck = obj("AA:00:00:00:00:02", "Climate - Deck");
const base10 = obj("AA:00:00:00:00:03", "Climate - Basement 10");
const base4 = obj("AA:00:00:00:00:04", "climate - basement 4");
const tile = obj("AA:00:00:00:00:05", "Keys Tile");
{
  const T = tab({ placed: [washer, deck, base10, base4], unplaced: [tile] });
  await flush();
  const all = textOf(T.root);
  const at = all.indexOf("Placed Beacons (4)");
  check("Placed Beacons is drawn with its count", at >= 0, true);
  const cards = all.slice(at);
  check("the placed cards sort by their names, numbers in number order",
    order(cards, ["Washing Machine", "Climate - Deck", "Climate - Basement 10", "climate - basement 4"]),
    ["climate - basement 4", "Climate - Basement 10", "Climate - Deck", "Washing Machine"]);
  const count = (s, w) => s.split(w).length - 1;
  check("each placed card offers Details and Relocate", [count(cards, "Details"), count(cards, "Relocate")], [4, 4]);
  const avail = all.slice(all.indexOf("BLE Objects for Calibration"), at);
  check("BLE Objects for Calibration counts only the unplaced device", avail.includes("BLE Objects for Calibration (1)"), true);
  check("it says how many it left out as placed", avail.includes("4 placed"), true);
  check("the unplaced device is listed there", avail.includes("Keys Tile"), true);
  check("no placed device is listed there", ["Washing Machine", "Climate - Deck"].filter(n => avail.includes(n)), []);

  // Ignore device on the unplaced row: it saves the key, and the row leaves the list.
  const btn = T.root.querySelectorAll("button").find(b => textOf(b) === "Ignore device");
  check("the unplaced row offers Ignore device", !!btn, true);
  if (btn) {
    btn.click();
    await flush();
    check("Ignore device saves the key in excluded_objects", T.saved, [{ excluded_objects: [tile.key] }]);
    const after = textOf(T.root);
    const listNow = after.slice(after.indexOf("BLE Objects for Calibration"), after.indexOf("Placed Beacons"));
    check("the ignored device leaves the list at once", listNow.includes("Keys Tile"), false);
    // The panel draws the page again after a settings save; the Ignored devices list reads the saved settings.
    const again = textOf(CAL.render(T.ctx));
    await flush();
    check("drawn again, it shows among the ignored devices with Stop ignoring",
      again.includes("Ignored devices") && again.includes("Stop ignoring"), true);
    check("drawn again, it stays out of the list",
      again.slice(again.indexOf("BLE Objects for Calibration"), again.indexOf("Placed Beacons")).includes("Keys Tile"), false);
  }
}
{
  // Nothing placed: no Placed Beacons card, and the list holds every device.
  const T = tab({ placed: [], unplaced: [washer, tile, deck, base10, base4] });
  await flush();
  const all = textOf(T.root);
  check("with nothing placed, no Placed Beacons heading", all.includes("Placed Beacons ("), false);
  const list = all.slice(all.indexOf("BLE Objects for Calibration (5)"));
  check("with nothing placed, every device is in the list, by name, numbers in number order",
    order(list, ["Washing Machine", "Keys Tile", "Climate - Deck", "Climate - Basement 10", "climate - basement 4"]),
    ["climate - basement 4", "Climate - Basement 10", "Climate - Deck", "Keys Tile", "Washing Machine"]);
}

{
  // Receivers as beacons: the server's place for a receiver's own beacon, drawn as a server mark on the map.
  const markup = (n) => (n ? (n._html || "") + (n.children || []).map(markup).join("") : "");
  const rx = { source: "94:08:53:2A:F6:40", label: "LKiosk - Kitchen", x: 0.2, y: 0.3 };
  const key = "ibeacon:fde3b150-2f64-43ba-aee9-867f75ee4a6f:298:63040";
  const away = { key, kind: "ibeacon", x_m: 5, y_m: 4, floor_id: "main" };     // (0.5, 0.5) on the plan
  const near = { ...away, x_m: 2.1, y_m: 2.4 };                                // (0.21, 0.30): beside the receiver
  const drawn = async (settings, receiverBeacons) => {
    const T = tab({ placed: [], unplaced: [tile], settings, receivers: [rx], receiverBeacons });
    await flush();
    return markup(T.root);
  };
  const on = await drawn({ receiver_beacons: true }, [away]);
  check("with Receivers as beacons on, the receiver's beacon gets a server mark", on.includes(`data-receiver-beacon="${key}"`), true);
  check("the mark's tip names the receiver and the server's metres",
    unentity(on).includes(`data-tip="LKiosk - Kitchen's beacon, server: 5.00, 4.00 m"`), true);
  check("with the option off, no server mark", (await drawn({ receiver_beacons: false }, [away])).includes("data-receiver-beacon"), false);
  check("a server place beside the receiver draws no mark", (await drawn({ receiver_beacons: true }, [near])).includes("data-receiver-beacon"), false);
  check("no server place, no mark", (await drawn({ receiver_beacons: true }, [])).includes("data-receiver-beacon"), false);
}

{
  // Erase calibration points: the dialog and the toast name the beacon as its card does; the points are
  // matched by the placement's own saved label and key, and by the live device's address, never by that name.
  const fridge = obj("E2:4C:58:25:DE:D3", "Climate - Refrigerator Level 1");
  const points = [
    { id: "p1", device_id: "", label: "FRIDGE" },                           // the saved label
    { id: "p2", device_id: fridge.key, label: "" },                         // the key
    { id: "p3", device_id: "E2:4C:58:25:DE:D3", label: "" },                // the live device's address
    { id: "p4", device_id: "", label: "Climate - Refrigerator Level 1" },   // the shown name only
    { id: "p5", device_id: "BLE:11:22:33:44:55:66", label: "Other" },       // another device
  ];
  const T = tab({ placed: [fridge], unplaced: [], labels: { [fridge.key]: "Fridge" }, points });
  await flush();
  const btn = T.root.querySelectorAll("button").find(b => textOf(b) === "Erase calibration points");
  check("the placed card offers Erase calibration points", !!btn, true);
  if (btn) {
    btn.click();
    // The erase awaits the dialog, the calibration read and one delete per point: flush until its toast is in.
    for (let i = 0; i < 50 && !T.toasts.length; i++) await flush();
    check("the question names the beacon as its card does",
      T.dialogs.some(d => d.includes('Erase every calibration point of "Climate - Refrigerator Level 1"?')), true);
    check("the erase matches the saved label, the key and the address, never the shown name",
      [...T.deleted].sort(), ["p1", "p2", "p3"]);
    check("the toast names the beacon as its card does",
      T.toasts.filter(m => m.startsWith("Erase")), ["Erased 3 calibration points of Climate - Refrigerator Level 1"]);
  }
}

{
  // The fabric's pin is where a placed beacon is drawn: at the first draw, again when the pin moves, and after
  // Discard changes. A beacon moved by hand keeps its spot until then.
  const T = tab({ placed: [deck], unplaced: [], fabric: { [deck.key]: { x_m: 3, y_m: 2, floor_id: "main" } } });   // (0.3, 0.25)
  await flush();
  const spot = () => { const b = T.state._calibBeacon.draftBeacons.m1[0]; return [b.x, b.y]; };
  check("the first draw places the beacon at its fabric pin, not the plan's stored spot", spot(), [0.3, 0.25]);
  T.state.model.beacon_positions_m = { [deck.key]: { x_m: 6, y_m: 4, floor_id: "main" } };     // (0.6, 0.5)
  CAL.render(T.ctx);
  await flush();
  check("a moved pin moves the beacon at the next draw", spot(), [0.6, 0.5]);
  const b = T.state._calibBeacon.draftBeacons.m1[0];
  b.x = 0.9; b.y = 0.1; T.state._calibBeacon.dirtyMaps.m1 = true;
  T.state.model.beacon_positions_m = { [deck.key]: { x_m: 7, y_m: 4, floor_id: "main" } };     // (0.7, 0.5)
  const root = CAL.render(T.ctx);
  await flush();
  check("a beacon moved by hand keeps its spot while the pin moves", spot(), [0.9, 0.1]);
  const discard = root.querySelectorAll("button").find(n => textOf(n) === "Discard changes");
  check("the tab offers Discard changes", !!discard, true);
  if (discard) {
    discard.click();
    await flush();
    check("Discard changes puts the beacon back on its fabric pin", spot(), [0.7, 0.5]);
  }
}

{
  // One RSSI for one device: the bar above the map and the beacon's card read the current poll, and each poll
  // rewrites both in place (state._liveParts). The tab is in the page, as the panel's is.
  const T = tab({ placed: [deck, washer], unplaced: [] });
  document.body.appendChild(T.root);
  const bs = T.state._calibBeacon;
  const deckBk = bs.draftBeacons.m1.find(b => b.key === deck.key);
  bs.selectedBk = { mapId: "m1", bkId: deckBk.id };
  const root = CAL.render(T.ctx);
  document.body.replaceChildren(root);
  await flush();
  const count = (w) => textOf(root).split(w).length - 1;
  check("drawn: the bar and the card give the same RSSI", count("-60 dBm"), 2 + 1);   // and the other card's
  // A new poll, then a change that redraws the bar and the cards without a new draw of the tab.
  T.state.live.snapshot = { ...T.state.live.snapshot, objects: { ...T.state.live.snapshot.objects,
    list: [{ ...deck, rssi: -66 }] } };
  // The Washing Machine's card: its Relocate carries the key, and Unplace follows it in the same row.
  const reloc = root.querySelectorAll("button").find(b => b.getAttribute("data-beacon-relocate") === washer.key);
  const row = reloc ? reloc.parentNode.children : [];
  const unplace = row[row.indexOf(reloc) + 1];
  check("the Washing Machine's card offers Unplace", !!unplace && textOf(unplace), "Unplace");
  if (unplace) unplace.click();
  for (let i = 0; i < 10; i++) await flush();
  check("Unplace took the Washing Machine off and kept the selected Deck",
    [textOf(root).includes("Placed Beacons (1)"), bs.selectedBk && bs.selectedBk.bkId === deckBk.id], [true, true]);
  // The bar above the map is the line that says where the beacon is placed; the cards follow Placed Beacons.
  const find = (n, f) => (f(n) ? n : (n.children || []).map(c => find(c, f)).find(Boolean));
  const bar = find(root, n => String(n._html || "").includes("Placed in:"));
  const all = textOf(root), cards = all.slice(all.indexOf("Placed Beacons"));
  check("redrawn after a new poll, the bar gives its RSSI", bar ? [textOf(bar).includes("-66 dBm"), textOf(bar).includes("-60 dBm")] : null, [true, false]);
  check("redrawn after a new poll, the card gives the same RSSI", [cards.includes("-66 dBm"), cards.includes("-60 dBm")], [true, false]);
  check("the tab registers its live values with the panel", T.state._liveParts && T.state._liveParts.view, "calibration");
  // state._liveParts.update() at each poll: the case below ("The whole tab follows each poll").
  document.body.replaceChildren();
}

{
  // The whole tab follows each poll while it is open, with no new draw (T0389): the operator had to click off the
  // page and back for anything but the RSSI to change. The panel calls state._liveParts.update() at each poll.
  const T = tab({ placed: [deck], unplaced: [tile] });
  const root = T.root;
  document.body.replaceChildren(root);
  await flush();
  const bs = T.state._calibBeacon;
  const markup = (n) => (n ? (n._html || "") + (n.children || []).map(markup).join("") : "");
  const listText = () => { const a = textOf(root); return a.slice(a.indexOf("BLE Objects for Calibration"), a.indexOf("Placed Beacons")); };
  const pickerText = () => { const s = root.querySelectorAll("select").find(n => textOf(n).includes("select beacon to add")); return s ? textOf(s) : ""; };
  const poll = (list) => {
    T.state.live.snapshot = { ...T.state.live.snapshot, objects: { ...T.state.live.snapshot.objects, list } };
    T.state._liveParts.update();
  };
  const garage = obj("AA:00:00:00:00:09", "Garage Tag");
  const mapBefore = markup(root);
  poll([{ ...deck, rssi: -62, x_m: 5, y_m: 4, floor_id: "main", room: "Kitchen" }, tile, garage]);
  check("a new poll adds a new device to BLE Objects for Calibration", listText().includes("Garage Tag"), true);
  check("and to the picker", pickerText().includes("Garage Tag"), true);
  check("the placed card reads the new poll", textOf(root).slice(textOf(root).indexOf("Placed Beacons")).includes("-62 dBm"), true);
  check("the map is drawn again with the beacon's live position", markup(root) !== mapBefore && bs._liveBeaconKeys.has(deck.key), true);

  // Held back while someone works on the tab, then caught up at the next poll.
  const nfc = obj("AA:00:00:00:00:0A", "NFC Fob");
  bs._dragging = true;
  poll([deck, tile, garage, nfc]);
  check("a drag holds every part back", listText().includes("NFC Fob"), false);
  bs._dragging = false;
  poll([deck, tile, garage, nfc]);
  check("the next poll after the drag catches up", listText().includes("NFC Fob"), true);

  const pressed = (n) => (n._listeners && n._listeners.pointerdown && n._listeners.pointercancel ? n
    : (n.children || []).map(pressed).find(Boolean));
  const tabNode = pressed(root);
  const lamp = obj("AA:00:00:00:00:0B", "Lamp Tag");
  check("the tab listens for a held press", !!tabNode, true);
  if (tabNode) {
    tabNode.dispatchEvent({ type: "pointerdown" });
    poll([deck, tile, garage, nfc, lamp]);
    check("a held press holds every part back", listText().includes("Lamp Tag"), false);
    tabNode.dispatchEvent({ type: "pointerup" });
    poll([deck, tile, garage, nfc, lamp]);
    check("released, the next poll catches up", listText().includes("Lamp Tag"), true);
  }

  // A focused select keeps its own part, and only that part. The focus is on the tab's root node, as on the panel's
  // shadow root.
  const top = root.getRootNode();
  const picker = root.querySelectorAll("select").find(n => textOf(n).includes("select beacon to add"));
  const key = obj("AA:00:00:00:00:0C", "Car Key");
  top.activeElement = picker;
  poll([deck, tile, garage, nfc, lamp, key]);
  check("a focused picker keeps its list", pickerText().includes("Car Key"), false);
  check("while the other parts follow the poll", listText().includes("Car Key"), true);
  top.activeElement = null;
  poll([deck, tile, garage, nfc, lamp, key]);
  check("unfocused, the picker catches up", pickerText().includes("Car Key"), true);

  // A focused checkbox (Pin here, after a click) holds nothing back.
  const box = root.querySelectorAll("input")[0];
  const bell = obj("AA:00:00:00:00:0D", "Bell Tag");
  if (box) {
    box.type = "checkbox";
    top.activeElement = box;
    poll([deck, tile, garage, nfc, lamp, key, bell]);
    check("a focused checkbox holds nothing back", listText().includes("Bell Tag"), true);
    top.activeElement = null;
  }
  document.body.replaceChildren();
}

{
  // A tap on a pin on the map selects its beacon, and the beacon list marks that card at once, not at the next poll
  // (T0389). The pins are markup in the map (innerHTML), so the press goes to the map's own listener with a target
  // that answers closest("[data-bk-id]"), and the release to the document's pointerup listener.
  const T = tab({ placed: [deck, washer], unplaced: [] });
  document.body.appendChild(T.root);
  await flush();
  const bs = T.state._calibBeacon;
  const washerBk = bs.draftBeacons.m1.find(b => b.key === washer.key);
  const docListeners = {};
  const add0 = document.addEventListener, remove0 = document.removeEventListener;
  document.addEventListener = (type, fn) => { (docListeners[type] ||= []).push(fn); };
  document.removeEventListener = (type, fn) => { docListeners[type] = (docListeners[type] || []).filter(f => f !== fn); };
  const all = (n, out = []) => { for (const c of n.children || []) { out.push(c); all(c, out); } return out; };
  const mapPress = all(T.root).flatMap(n => (n._listeners && n._listeners.pointerdown) || [])
    .find(f => String(f).includes('closest("[data-bk-id]")'));
  const marked = () => all(T.root).filter(n => n.localName === "div" && String(n.style && n.style.cssText || "")
    .includes("border:1px solid #5eead4")).map(n => textOf(n).includes("Washing Machine") ? "Washing Machine"
    : textOf(n).includes("Climate - Deck") ? "Climate - Deck" : "other");
  // The case names avoid "pin" and "mark": other tests pick their cases by those words.
  check("a map tap: no card is highlighted before the tap", marked(), []);
  check("a map tap: the map listens for a press on a beacon", !!mapPress, true);
  if (mapPress) {
    const pin = { getAttribute: (a) => ({ "data-map-id": "m1", "data-bk-id": washerBk.id, "data-z": "0" })[a] ?? null };
    const ev = { type: "pointerdown", clientX: 100, clientY: 100, target: { closest: (q) => (q === "[data-bk-id]" ? pin : null) },
      preventDefault() {}, stopPropagation() {} };
    mapPress(ev);
    for (const f of (docListeners.pointerup || []).slice()) f({ ...ev, type: "pointerup" });
    await flush();
    check("a map tap selects the beacon it hit", bs.selectedBk && bs.selectedBk.bkId, washerBk.id);
    check("a map tap highlights that beacon's card in the list at once", marked(), ["Washing Machine"]);
  }
  document.addEventListener = add0;
  document.removeEventListener = remove0;
  document.body.replaceChildren();
}

{
  // The room walk (T0389): its tab only with Settings' calibration_room_walk on; a stored walk tab with it off opens
  // Tune instead.
  const T = tab({ placed: [deck], unplaced: [] });
  const tabsOf = (root) => root.querySelectorAll("button").map(textOf).filter((s) => s === "Walk a room");
  T.state.settings.calibration_room_walk = true;
  const on = CAL.render(T.ctx);
  await flush();
  check("walk tab: offered with the room walk on", tabsOf(on).length, 1);
  T.state.settings.calibration_room_walk = false;
  T.state._calib.tab = "walk";
  const off = CAL.render(T.ctx);
  await flush();
  check("walk tab: none with it off, and a stored walk tab opens Tune", [tabsOf(off).length, T.state._calib.tab], [0, "tune"]);
}

{
  // Pin & Listen and Roam on a floor with no metre scale (T0389): the way to Measure, not points that a save refuses.
  // Before model_get has answered, nothing is blocked.
  const T = tab({ placed: [deck], unplaced: [] });
  const SAY = "This floor needs a measurement first";
  const says = (which, transforms, loaded = true) => {
    T.state._calib.tab = which;
    T.state._calib.mapId = "m1";
    T.state._calib.deviceId = deck.key;   // a beacon picked, as the Beacon and floor tab sets it
    T.state._modelLoaded = loaded;
    T.state.model = { ...T.state.model, map_transforms: transforms };
    const root = CAL.render(T.ctx);
    return textOf(root).includes(SAY);
  };
  check("scale gate: Pin & Listen and Roam show the way to Measure on an unmeasured floor",
    [says("pin", {}), says("roam", {})], [true, true]);
  check("scale gate: a measured floor shows no such card", [says("pin", PLACED_MODEL.map_transforms), says("roam", PLACED_MODEL.map_transforms)], [false, false]);
  check("scale gate: before the model has answered, nothing is blocked", says("pin", {}, false), false);
}

{
  // The Cleanup card on Calibration → Model (T0389): an administrator's only, and shown only for a house with robot
  // vacuum readings, its only evidence here; it asks the server for that evidence alone.
  const model = async (admin, spots) => {
    // One calibration point: the tab draws its points list, and the card after it.
    const T = tab({ placed: [deck], unplaced: [], points: [{ id: "p1", room: "Kitchen", floor_id: "main", x_m: 1, y_m: 1, ts: 1, readings: {} }] });
    const asked = [];
    T.ctx.hass.user.is_admin = admin;
    T.ctx.actions.callWS = async (m) => { asked.push(m); return m.type === "padspan_ha/cleanup_get" ? { robot_spots: spots } : {}; };
    T.state._calib.tab = "model";
    const root = CAL.render(T.ctx);
    for (let i = 0; i < 4; i++) await flush();
    const card = root.querySelectorAll("div").find((n) => n.getAttribute("data-cleanup") === "card");    return [!!card, card ? !card.hidden : null, asked.filter((m) => m.type === "padspan_ha/cleanup_get").map((m) => m.evidence_only)];
  };
  check("cleanup card: an administrator's, shown with robot vacuum readings", await model(true, 3), [true, true, [true]]);
  check("cleanup card: hidden with no robot vacuum readings", await model(true, 0), [true, false, [true]]);
  check("cleanup card: none for someone who is not an administrator, and nothing asked", await model(false, 3), [false, null, []]);
}

console.log(JSON.stringify({ cases, failures }));
