// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The AR check of Calibration's Walk tab (views/calibration_ar.js, T0389 A307 and A308): what a view can say about
// WebXR before a walking calibration depends on it. It names the engine from the user agent, says whether WebXR and
// `immersive-ar` are there, and runs a short AR session that counts frames and reads which features the session took.
// The harness stands in for the browser: a fake `navigator.xr` and a fake session.
//
// usage: calibration_ar.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const WWW = process.argv[2];
const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const M = await import(pathToFileURL(join(WWW, "views", "calibration_ar.js")).href);

// ── the engine, from the user agent ──
const WEBVIEW = "Mozilla/5.0 (Linux; Android 14; SM-X200 Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/159.0.8154.107 Safari/537.36";
const CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.8154.107 Mobile Safari/537.36";
const FIREFOX = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:150.0) Gecko/20100101 Firefox/150.0";
const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148";
const wv = M.engineOf(WEBVIEW), ch = M.engineOf(CHROME);
check("an Android WebView is Chromium and says so", wv.engine === "Chromium" && wv.webview === true && wv.version === 159 && wv.os === "Android 14", wv);
check("Chrome on Android is Chromium and no WebView", ch.engine === "Chromium" && ch.webview === false && ch.version === 159, ch);
const EDGE = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Mobile Safari/537.36 EdgA/133.0.0.0";
check("Edge on Android is Chromium, named Edge", M.engineOf(EDGE).engine === "Chromium" && M.engineOf(EDGE).browser === "Edge" && M.engineOf(EDGE).version === 133, M.engineOf(EDGE));
check("the browser of a WebView is WebView and of Chrome is Chrome", wv.browser === "WebView" && ch.browser === "Chrome", [wv.browser, ch.browser]);
check("Firefox is Gecko", M.engineOf(FIREFOX).engine === "Gecko", M.engineOf(FIREFOX));
check("an iPhone's view is WebKit", M.engineOf(IOS).engine === "WebKit" && M.engineOf(IOS).os === "iOS 18.0", M.engineOf(IOS));
check("no user agent is unknown", M.engineOf("").engine === "unknown" && M.engineOf(undefined).engine === "unknown");

// ── the verdict ──
check("an insecure page cannot run WebXR", M.arVerdict({ secure: false, xr: true, arSupported: true }) === "insecure");
check("no navigator.xr is no WebXR", M.arVerdict({ secure: true, xr: false, arSupported: null }) === "no_xr");
check("WebXR with no immersive-ar", M.arVerdict({ secure: true, xr: true, arSupported: false }) === "no_ar");
check("immersive-ar supported is ready", M.arVerdict({ secure: true, xr: true, arSupported: true }) === "ready");
check("an unanswered check is unknown", M.arVerdict({ secure: true, xr: true, arSupported: null }) === "unknown");

// ── the facts, from a stand-in browser ──
const env = (xr, extra = {}) => ({ userAgent: WEBVIEW, isSecureContext: true, xr, ...extra });
const xrWith = (ar) => ({ isSessionSupported: async (mode) => (mode === "immersive-ar" ? ar : false) });
let f = await M.collectFacts(env(xrWith(true)));
check("facts: a supporting browser", f.xr === true && f.arSupported === true && f.secure === true && f.engine.engine === "Chromium", f);
f = await M.collectFacts(env(undefined));
check("facts: no navigator.xr", f.xr === false && f.arSupported === null, f);
f = await M.collectFacts(env({ isSessionSupported: async () => { throw new Error("blocked by permissions policy"); } }));
check("facts: a check that throws is kept as its words", f.xr === true && f.arSupported === null && /permissions policy/.test(f.error), f);

// ── the session options ──
const opt = M.sessionOptions("ROOT");
check("options: the floor, the hit test and the depth are asked for, none required",
  !opt.requiredFeatures && opt.optionalFeatures.includes("local-floor") && opt.optionalFeatures.includes("hit-test")
  && opt.optionalFeatures.includes("depth-sensing") && opt.optionalFeatures.includes("dom-overlay"), opt);
check("options: the overlay's root and the depth's usage are named", opt.domOverlay.root === "ROOT" && opt.depthSensing.usagePreference[0] === "cpu-optimized", opt);

// ── a short session on a fake XR ──
function fakeXr({ enabled = ["local-floor", "hit-test"], fail = null, frames = 5, tracked = true, emulated = false } = {}) {
  let t = 0;
  const session = {
    enabledFeatures: enabled,
    ended: false,
    updateRenderState() {},
    async requestReferenceSpace() { return {}; },
    requestAnimationFrame(cb) {
      if (this.ended) return 0;
      t += 100;
      const n = t / 100;
      setTimeout(() => cb(t, {
        getViewerPose: () => (tracked ? { emulatedPosition: emulated, transform: { position: { x: 0.1 * n, y: 1.3, z: -0.2 * n } } } : null),
      }), 0);
      return n;
    },
    async end() { this.ended = true; },
  };
  return {
    isSessionSupported: async () => true,
    requestSession: async () => { if (fail) throw new Error(fail); return session; },
    _session: session,
    _frames: frames,
  };
}
const gl = { makeXRCompatible: async () => {} };
const baseEnv = (xr) => ({ userAgent: WEBVIEW, isSecureContext: true, xr, createGl: () => gl, XRWebGLLayer: class { constructor() {} }, overlay: "ROOT", maxFrames: 5, now: (() => { let x = 0; return () => (x += 100); })() });
let run = await M.runArTest(baseEnv(fakeXr()));
check("session: it runs, counts frames and keeps the features", run.ok === true && run.frames === 5 && run.features.join() === "local-floor,hit-test", run);
check("session: a tracked pose is the first position", run.tracked === true && run.first.y === 1.3 && run.last.x > run.first.x, run);
check("session: the pose rate follows the frame times", Math.abs(run.hz - 10) < 0.5, run);
run = await M.runArTest(baseEnv(fakeXr({ fail: "NotSupportedError: immersive-ar is not supported" })));
check("session: a refusal is the words of its error", run.ok === false && /not supported/.test(run.error), run);
run = await M.runArTest(baseEnv(fakeXr({ tracked: false })));
check("session: frames with no pose are not tracking", run.ok === true && run.tracked === false, run);
run = await M.runArTest(baseEnv(undefined));
check("session: no WebXR is no session", run.ok === false && run.error === "no_xr", run);

// ── the line that the person reads out ──
const line = M.reportLine(await M.collectFacts(env(xrWith(true))), await M.runArTest(baseEnv(fakeXr())));
check("report: engine, support, features and rate in one line", /Chromium 159/.test(line) && /WebView/.test(line) && /immersive-ar/.test(line) && /local-floor/.test(line) && /Hz/.test(line), line);
check("report: without a session it says so", /not run/.test(M.reportLine(await M.collectFacts(env(xrWith(true))), null)));

// ── the card's buttons: they work when AR is there (a button set with el(.., {disabled: false}) was disabled, since
//    setAttribute("disabled", "false") sets the attribute, and the card's two buttons did nothing) ──
class FakeEl {
  constructor(tag) { this.tag = tag; this.attrs = {}; this.children = []; this.listeners = {}; this.disabled = false; this.isConnected = false; this.className = ""; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === "disabled") this.disabled = true; }      // as a browser: the attribute disables
  appendChild(c) { this.children.push(c); return c; }
  addEventListener(type, fn) { this.listeners[type] = fn; }
  text() { return this.children.map((c) => (typeof c === "string" ? c : c.text ? c.text() : "")).join(""); }
}
// panel.js `el`, as it is there.
function el(tag, attrs = {}, children = []) {
  const n = new FakeEl(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v;
    else if (k === "id") n.id = v;
    else if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  if (!Array.isArray(children)) children = [children];
  for (const c of children) { if (c === null || c === undefined) continue; n.appendChild(typeof c === "number" ? String(c) : c); }
  return n;
}
const buttons = (node, out = []) => { if (node.tag === "button") out.push(node); for (const c of node.children || []) if (c && typeof c === "object") buttons(c, out); return out; };
const cardWith = (facts, extra = {}) => M.renderArCheck({ actions: { renderRooms() {} } }, el,
  { _ar: { facts, run: null, camera: null, busy: false, asked: true, house: { state: "ready", data: { triangles: 10 } }, ...extra } });
const ready = { ua: WEBVIEW, engine: M.engineOf(CHROME), secure: true, xr: true, arSupported: true };
let bs = buttons(cardWith(ready));
check("the card has the two walk buttons and no camera test, and both are enabled when AR is available", bs.length === 2 && !bs.some((b) => /Run the AR test|Test the camera/.test(b.text())) && bs.every((b) => b.disabled === false && !("disabled" in b.attrs)), bs.map((b) => [b.text(), b.disabled, b.attrs]));
bs = buttons(cardWith({ ...ready, xr: false, arSupported: null }));
check("with no WebXR both AR walks are off", bs.length === 2 && bs[0].disabled === true && bs[1].disabled === true, bs.map((b) => b.disabled));
bs = buttons(cardWith(ready, { busy: true }));
check("while a test runs every button is off", bs.every((b) => b.disabled === true), bs.map((b) => b.disabled));
bs = buttons(cardWith(null));
check("before the facts arrive both AR walks are off", bs.length === 2 && bs[0].disabled === true && bs[1].disabled === true, bs.map((b) => b.disabled));

// ── a walk without depth does not ask for it ──
const plain = M.sessionOptions("ROOT", false);
check("options without depth: no depth feature and no depth preference", !plain.optionalFeatures.includes("depth-sensing") && plain.depthSensing === undefined && plain.optionalFeatures.includes("dom-overlay") && plain.domOverlay.root === "ROOT", plain);

// ── the card after a walk: a click handler outlives the card that it came from ──
// The first redraw replaced the card with a new render, and the redraw at the end of the walk took the old card, which is no
// longer on the page, so it did nothing and the buttons stayed off until the page was loaded again.
{
  const page = { current: null };
  FakeEl.prototype.replaceWith = function (n) { page.current = n; n.isConnected = true; this.isConnected = false; };
  const cs = { _ar: { facts: ready, run: null, camera: null, busy: false, asked: true, house: { state: "ready", data: { triangles: 10 } } } };
  const first = M.renderArCheck({ actions: { renderRooms() {} }, state: { model: { room_geometry_m: {} } } }, el, cs);
  first.isConnected = true; page.current = first;
  const walkBtn = buttons(first).find((b) => b.text() === "Start the AR walk");
  walkBtn.listeners.click();
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
  const after = buttons(page.current);
  check("after a walk that ends, the card on the page has its buttons on again", page.current !== first && after.length === 2 && after.every((b) => b.disabled === false), after.map((b) => [b.text(), b.disabled]));
  check("and it says why the walk did not start", /no room outline/.test(page.current.text()), page.current.text());
}

// ── the 3D house of the walk is made first ──
{
  let bs2 = buttons(cardWith(ready, { house: { state: "loading" } }));
  check("while the house is being made, the walk buttons are off and the card says so", bs2.length === 2 && bs2.every((b) => b.disabled === true) && /Preparing the 3D house/.test(cardWith(ready, { house: { state: "loading" } }).text()));
  const done = cardWith(ready, { house: { state: "ready", data: { triangles: 4321 } } });
  check("when it is ready, the card gives its size and the walk buttons are on", /The 3D house is ready: 4321 triangles/.test(done.text()) && buttons(done).length === 2 && buttons(done).every((b) => b.disabled === false));
  const failed = cardWith(ready, { house: { state: "error", error: "timeout" } });
  check("when it failed, the card says why, the walk buttons are off, and a button tries again", /could not be prepared: timeout/.test(failed.text()) && buttons(failed).filter((b) => /Start the AR walk/.test(b.text())).every((b) => b.disabled === true) && buttons(failed).some((b) => b.text() === "Prepare the 3D house again"));
  check("before the house is asked for, the walk buttons are off", buttons(cardWith(ready, { house: null })).every((b) => b.disabled === true));
}

// ── where PadSpan puts the phone now ──
{
  const snap = { objects: { list: [
    { key: "ibeacon:u:1:2", entity_id: "device_tracker.phone", address: "AA:BB:CC:00:00:01", all_addresses: ["AA:BB:CC:00:00:01", "aa:bb:cc:00:00:02"], x_m: 3.5, y_m: 2.25, floor_id: "main" },
    { key: "tag", address: "AA:BB:CC:00:00:09", x_m: 1, y_m: 1, floor_id: "up" },
    { key: "nopos", entity_id: "device_tracker.nopos", address: "AA:BB:CC:00:00:0A" },
    { key: "linked", address: "AA:BB:CC:00:00:0B", linked_entities: ["device_tracker.linked"], x_m: 5, y_m: 6, floor_id: "main" },
  ] } };
  const want = { x_m: 3.5, y_m: 2.25, floor_id: "main" };
  check("the device is found by entity id, key, address, and any other address in either case", ["device_tracker.phone", "ibeacon:u:1:2", "AA:BB:CC:00:00:01", "AA:BB:CC:00:00:02", "aa:bb:cc:00:00:02"].every((id) => JSON.stringify(M.estimateOf(snap, id)) === JSON.stringify(want)), M.estimateOf(snap, "aa:bb:cc:00:00:02"));
  check("a device linked to an object by a linked entity is found", M.estimateOf(snap, "device_tracker.linked").x_m === 5);
  check("the addresses of a device are all those of its object, in capitals, and only addresses", JSON.stringify(M.addressesOf(snap, "device_tracker.phone")) === JSON.stringify(["AA:BB:CC:00:00:01", "AA:BB:CC:00:00:02"]) && JSON.stringify(M.addressesOf({ objects: { list: [{ key: "ibeacon:u:1:2", address: "ibeacon:u:1:2", all_addresses: ["aa:bb:cc:00:00:07"] }] } }, "ibeacon:u:1:2")) === JSON.stringify(["AA:BB:CC:00:00:07"]), M.addressesOf(snap, "device_tracker.phone"));
  check("a device that is an address and has no object is its own address, and an unknown name has none", JSON.stringify(M.addressesOf(null, "aa:bb:cc:00:00:55")) === JSON.stringify(["AA:BB:CC:00:00:55"]) && M.addressesOf(snap, "device_tracker.nobody").length === 0 && M.addressesOf(snap, "").length === 0);
  check("no device, an unknown device, a device with no position and no snapshot are all null", M.estimateOf(snap, "") === null && M.estimateOf(snap, "device_tracker.nobody") === null && M.estimateOf(snap, "device_tracker.nopos") === null && M.estimateOf(null, "device_tracker.phone") === null);
}

console.log(JSON.stringify({ cases, failures }));
