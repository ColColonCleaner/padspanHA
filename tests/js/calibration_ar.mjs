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

// ── the line that the operator reads out ──
const line = M.reportLine(await M.collectFacts(env(xrWith(true))), await M.runArTest(baseEnv(fakeXr())));
check("report: engine, support, features and rate in one line", /Chromium 159/.test(line) && /WebView/.test(line) && /immersive-ar/.test(line) && /local-floor/.test(line) && /Hz/.test(line), line);
check("report: without a session it says so", /not run/.test(M.reportLine(await M.collectFacts(env(xrWith(true))), null)));

console.log(JSON.stringify({ cases, failures }));
