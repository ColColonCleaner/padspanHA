// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// Calibration → Walk a room → the AR check (T0389 A307, A308). A walking calibration lets the phone's camera track its
// own place (WebXR `immersive-ar`), and the receivers' readings of the beacon are joined to that path by time. Whether
// it can run depends on the view that shows the page: Chrome on Android has it, and an app's view may not. This card
// says what the view in front of the person can do, runs a few seconds of AR to prove it, and gives one line to read
// out. The facts and the session are functions of a stand-in environment, so node runs them (tests/js/calibration_ar.mjs).
// Its words in the panel's language (views/i18n.js; English is the key); loaded on its own, the English with its
// {placeholders} filled.
const _fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v && Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m));
const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`).catch(() => ({ t: _fill }));
// The AR walk page. Where it cannot load, the card has no button for it. three.js loads only when the walk starts.
const { startArWalk } = await import(`./ar_walk.js${new URL(import.meta.url).search}`).catch(() => ({ startArWalk: null }));
// The 3D house for the walk, taken out of Live Aboard's view once (ar_walk_house.js). Missing, there is no walk.
const { prepareHouse } = await import(`./ar_walk_house.js${new URL(import.meta.url).search}`).catch(() => ({ prepareHouse: null }));

/** Where PadSpan puts the device now, from the live snapshot: {x_m, y_m, floor_id}, or null. The device is found as the Walk tab
 *  finds it: by entity id, key, canonical id, or any of its addresses. */
export function estimateOf(snap, deviceId) {
  const o = objectOf(snap, deviceId);
  return o && Number.isFinite(o.x_m) && Number.isFinite(o.y_m) ? { x_m: o.x_m, y_m: o.y_m, floor_id: String(o.floor_id || "") } : null;
}

/** The live object of a device, found by entity id, key, canonical id, or any of its addresses, or null. */
function objectOf(snap, deviceId) {
  const id = String(deviceId || "").trim();
  if (!id) return null;
  const up = id.toUpperCase();
  const list = (snap && snap.objects && snap.objects.list) || [];
  const has = (o) => [o.address, ...(o.all_addresses || [])].some((a) => a && String(a).toUpperCase() === up);
  return list.find((x) => x && (x.entity_id === id || x.key === id || x.canonical_id === id || x.address === id || has(x)))
    || list.find((x) => x && (x.linked_entities || []).includes(id)) || null;
}

/** Every address that the device's object holds, in capitals, or the device's own id when it is an address and no object is
 *  found. These are the addresses that the server follows for the walk. */
export function addressesOf(snap, deviceId) {
  const o = objectOf(snap, deviceId);
  const out = new Set();
  if (o) for (const a of [o.address, ...(o.all_addresses || [])]) if (a && /^[0-9A-Fa-f]{2}(:[0-9A-Fa-f]{2}){5}$/.test(String(a))) out.add(String(a).toUpperCase());
  const id = String(deviceId || "").trim().toUpperCase();
  if (!out.size && /^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/.test(id)) out.add(id);
  return [...out];
}

/** The engine behind a user agent: {engine, version, webview, os}. An Android WebView names itself with `; wv)`. */
export function engineOf(ua) {
  const s = String(ua || "");
  const none = { engine: "unknown", version: null, webview: false, os: "" };
  if (!s) return none;
  const android = /Android (\d+(?:\.\d+)*)/.exec(s);
  const ios = /(?:iPhone OS|CPU OS) (\d+)_(\d+)/.exec(s);
  const os = android ? `Android ${android[1]}` : ios ? `iOS ${ios[1]}.${ios[2]}` : "";
  const chrome = /Chrome\/(\d+)/.exec(s);
  if (chrome) {
    const webview = /;\s*wv\)/.test(s);
    // The browser on the Chromium engine: Edge and Samsung Internet name themselves after Chrome's token.
    const browser = /EdgA?\//.test(s) ? "Edge" : /SamsungBrowser\//.test(s) ? "Samsung Internet" : /OPR\//.test(s) ? "Opera" : webview ? "WebView" : "Chrome";
    return { engine: "Chromium", version: Number(chrome[1]), webview, os, browser };
  }
  const gecko = /Firefox\/(\d+)/.exec(s);
  if (gecko) return { engine: "Gecko", version: Number(gecko[1]), webview: false, os };
  if (/AppleWebKit/.test(s)) return { engine: "WebKit", version: null, webview: false, os };
  return none;
}

/** What the facts say: insecure | no_xr | no_ar | ready | unknown. */
export function arVerdict(f) {
  if (!f || !f.secure) return "insecure";
  if (!f.xr) return "no_xr";
  if (f.arSupported === false) return "no_ar";
  if (f.arSupported === true) return "ready";
  return "unknown";
}

/** The facts of a view: env = {userAgent, isSecureContext, xr}. A check that throws is kept as its words. */
export async function collectFacts(env) {
  const f = { ua: String((env && env.userAgent) || ""), engine: engineOf(env && env.userAgent), secure: !!(env && env.isSecureContext),
    xr: !!(env && env.xr), arSupported: null };
  if (env && env.xr) {
    try { f.arSupported = !!(await env.xr.isSessionSupported("immersive-ar")); }
    catch (e) { f.error = String((e && e.message) || e); }
  }
  return f;
}

/** The options of the AR session: the floor, the hit test, the depth and the overlay are asked for and none is required,
 *  so the session starts on what the view has, and `enabledFeatures` says what it took. */
export function sessionOptions(root, depth = true) {
  const out = {
    optionalFeatures: ["local-floor", "hit-test", "plane-detection", "dom-overlay"],
    domOverlay: { root },
  };
  // Depth is asked for only where the person wants it: it costs the phone work in each frame.
  if (depth) {
    out.optionalFeatures.splice(2, 0, "depth-sensing");
    out.depthSensing = { usagePreference: ["cpu-optimized"], dataFormatPreference: ["luminance-alpha"] };
  }
  return out;
}

/** A few seconds of AR: env = {xr, createGl, XRWebGLLayer, overlay, maxFrames, seconds, onFrame}. It counts frames, reads
 *  the camera's position in each, and ends the session. {ok, frames, hz, tracked, emulated, first, last, features, error}. */
export async function runArTest(env) {
  if (!env || !env.xr) return { ok: false, error: "no_xr" };
  let session;
  try { session = await env.xr.requestSession("immersive-ar", sessionOptions(env.overlay)); }
  catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  const out = { ok: true, frames: 0, hz: 0, tracked: false, emulated: false, first: null, last: null,
    features: Array.from(session.enabledFeatures || []) };
  try {
    const gl = env.createGl();
    if (gl && gl.makeXRCompatible) await gl.makeXRCompatible();
    session.updateRenderState({ baseLayer: new env.XRWebGLLayer(session, gl) });
    let space = null;
    for (const kind of ["local-floor", "local", "viewer"]) {
      try { space = await session.requestReferenceSpace(kind); break; } catch (_e) { /* the next kind */ }
    }
    const maxFrames = env.maxFrames || 600, maxMs = (env.seconds || 6) * 1000;
    let t0 = null, t1 = null;
    await new Promise((resolve) => {
      const step = (time, frame) => {
        if (t0 === null) t0 = time;
        t1 = time;
        out.frames += 1;
        const pose = space && frame && frame.getViewerPose ? frame.getViewerPose(space) : null;
        if (pose) {
          out.tracked = true;
          if (pose.emulatedPosition) out.emulated = true;
          const p = pose.transform.position;
          out.last = { x: p.x, y: p.y, z: p.z };
          if (!out.first) out.first = out.last;
        }
        const stop = env.onFrame ? env.onFrame(out.frames, out.last) === "stop" : false;
        if (stop || out.frames >= maxFrames || time - t0 >= maxMs) resolve(); else session.requestAnimationFrame(step);
      };
      session.requestAnimationFrame(step);
    });
    out.hz = t1 > t0 ? (out.frames - 1) / ((t1 - t0) / 1000) : 0;
  } catch (e) {
    out.ok = false;
    out.error = String((e && e.message) || e);
  }
  try { await session.end(); } catch (_e) { /* ended already */ }
  return out;
}

/** The one line that the person reads out: the engine, the support, and what a session showed. */
export function reportLine(f, run) {
  const e = f.engine || {};
  const engine = e.engine === "unknown" ? "engine unknown" : `${e.engine}${e.version ? " " + e.version : ""}${e.webview ? " in a WebView" : e.browser ? " (" + e.browser + ")" : ""}`;
  const parts = [engine + (e.os ? ", " + e.os : ""), `WebXR: ${f.xr ? "yes" : "no"}`,
    `immersive-ar: ${f.arSupported === true ? "supported" : f.arSupported === false ? "not supported" : "unknown"}`];
  if (!f.secure) parts.push("page not secure");
  if (f.error) parts.push(`check error: ${f.error}`);
  if (!run) parts.push("session: not run");
  else if (!run.ok) parts.push(`session failed: ${run.error}`);
  else parts.push(`session: ${run.frames} frames at ${run.hz.toFixed(1)} Hz, ${run.tracked ? (run.emulated ? "tracking (emulated)" : "tracking") : "no tracking"}, features ${run.features.join(",") || "none"}`);
  return parts.join("; ");
}

const VERDICT = {
  ready: () => t("AR is available here: this view can start an immersive-ar session."),
  no_xr: () => t("WebXR is not available in this view. Open this page in Chrome on the phone."),
  no_ar: () => t("WebXR is there, but this view does not support immersive-ar."),
  insecure: () => t("This page is not served over https, so WebXR cannot run."),
  unknown: () => t("The AR check has not answered yet."),
};

/** The card of the Walk tab. cs._ar keeps what was found, so a redraw of the tab does not lose it. */
export function renderArCheck(ctx, el, cs) {
  const st = cs._ar || (cs._ar = { facts: null, run: null, camera: null, busy: false, asked: false });
  // The card draws itself again in place, never the whole tab: what it learns arrives later, and a redraw of the tab
  // would also draw the rest of the Walk tab again (the ratchet in tests/test_ui_paradigm_ratchet.py counts those).
  // The card to replace is the newest one that was drawn, not the one of this call: a click handler outlives the card that
  // it came from, and a redraw that took the old card (already replaced) did nothing, so the buttons stayed off.
  let card = null;
  const redraw = () => { const cur = st.card; if (cur && cur.isConnected) cur.replaceWith(renderArCheck(ctx, el, cs)); };
  const win = typeof window !== "undefined" ? window : {};
  const nav = typeof navigator !== "undefined" ? navigator : {};
  if (!st.asked) {
    st.asked = true;
    collectFacts({ userAgent: nav.userAgent, isSecureContext: win.isSecureContext, xr: nav.xr }).then((f) => { st.facts = f; redraw(); });
  }
  // The 3D house is made once, in the background, as soon as AR is known to be there: the walk needs it, and a session must
  // start in the tap, so there is no time to make it then.
  const startHouse = () => {
    if (!prepareHouse || !ctx.state || !ctx.state.model) return;
    st.house = { state: "loading" };
    prepareHouse({ win, model: ctx.state.model, load: () => ctx.actions.callWS({ type: "padspan_ha/house3d_get" }) })
      .then((r) => { st.house = r.ok ? { state: "ready", data: r } : { state: "error", error: r.error }; redraw(); })
      .catch((e) => { st.house = { state: "error", error: String((e && e.message) || e) }; redraw(); });
  };
  if (!st.house && st.facts && arVerdict(st.facts) === "ready") startHouse();
  card = el("div", { class: "card" });
  st.card = card;
  card.appendChild(el("div", { class: "h2" }, t("Check AR on this phone")));
  card.appendChild(el("div", { class: "muted", style: "font-size:12px;line-height:1.5;margin-bottom:8px" },
    t("A walking calibration needs the phone's camera to track its own place (WebXR immersive-ar). This checks what this view can do. Run it in the Home Assistant app and in Chrome, and compare.")));
  const f = st.facts;
  if (f) {
    const e = f.engine;
    card.appendChild(el("div", { style: "font-size:13px;font-family:monospace;margin-bottom:6px" },
      t("Engine: {engine}", { engine: `${e.engine}${e.version ? " " + e.version : ""}${e.browser ? " (" + e.browser + ")" : ""}${e.os ? ", " + e.os : ""}` })));
    const id = arVerdict(f);
    card.appendChild(el("div", { style: `font-size:13px;font-weight:600;margin-bottom:8px;color:${id === "ready" ? "var(--ps-text-accent)" : "var(--ps-text-amber)"}` }, VERDICT[id]()));
  }
  const row = el("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px" });
  // The property, never the attribute: el() sets an attribute, and `disabled="false"` disables a button.
  const go = el("button", { class: "btn" }, t("Run the AR test"));
  go.disabled = !!(st.busy || !f || !f.xr);
  go.addEventListener("click", async () => {
    st.busy = true; st.run = null; redraw();
    const overlay = win.document.createElement("div");
    overlay.style.cssText = "position:fixed;left:0;right:0;bottom:0;padding:12px 12px calc(12px + env(safe-area-inset-bottom,0px));background:rgba(0,0,0,.55);color:#fff;font:14px monospace;z-index:2147483647";
    const text = win.document.createElement("div");
    const stop = win.document.createElement("button");
    stop.textContent = t("End AR");
    stop.style.cssText = "margin-top:8px;padding:8px 14px;font-size:14px";
    overlay.appendChild(text); overlay.appendChild(stop);
    win.document.body.appendChild(overlay);
    let ended = false;
    stop.addEventListener("click", () => { ended = true; });
    st.run = await runArTest({
      xr: nav.xr, overlay,
      createGl: () => win.document.createElement("canvas").getContext("webgl", { xrCompatible: true }),
      XRWebGLLayer: win.XRWebGLLayer, seconds: 8,
      onFrame: (n, p) => { text.textContent = p ? `${n}  x ${p.x.toFixed(2)}  y ${p.y.toFixed(2)}  z ${p.z.toFixed(2)}` : `${n}  …`; return ended ? "stop" : null; },
    });
    overlay.remove();
    st.busy = false; redraw();
  });
  row.appendChild(go);
  const cam = el("button", { class: "btn" }, t("Test the camera"));
  cam.disabled = !!st.busy;
  cam.addEventListener("click", async () => {
    try {
      const stream = await nav.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      stream.getTracks().forEach((tr) => tr.stop());
      st.camera = { ok: true };
    } catch (e) { st.camera = { ok: false, why: String((e && e.name) || e) }; }
    redraw();
  });
  row.appendChild(cam);
  // The AR walk: the house over the camera. The session must start in this tap, so startArWalk is called before any await.
  if (startArWalk) {
    for (const depth of [false, true]) {
      const walk = el("button", { class: "btn" }, depth ? t("Start the AR walk with depth") : t("Start the AR walk"));
      walk.disabled = !!(st.busy || !f || arVerdict(f) !== "ready" || !st.house || st.house.state !== "ready");
      walk.addEventListener("click", async () => {
        const snap = ctx.state && ctx.state.live && ctx.state.live.snapshot;
        const running = startArWalk({ win, nav, model: ctx.state && ctx.state.model, depth, house: st.house && st.house.data,
          estimate: estimateOf(snap, cs.deviceId), addresses: addressesOf(snap, cs.deviceId), deviceId: cs.deviceId || "",
          callWS: ctx.actions && ctx.actions.callWS ? (m) => ctx.actions.callWS(m) : null, sessionOptions: (root) => sessionOptions(root, depth) });
        st.busy = true; st.walk = null; redraw();
        try { st.walk = await running; } catch (e) { st.walk = { ok: false, error: String((e && e.message) || e) }; }
        st.busy = false; redraw();
      });
      row.appendChild(walk);
    }
  }
  card.appendChild(row);
  if (st.house) {
    const hs = st.house;
    const line = hs.state === "loading" ? t("Preparing the 3D house…")
      : hs.state === "ready" ? t("The 3D house is ready: {n} triangles.", { n: hs.data.triangles })
        : t("The 3D house could not be prepared: {why}", { why: hs.error });
    card.appendChild(el("div", { class: "muted", style: "font-size:12px;line-height:1.5;margin-bottom:4px" }, line));
    if (hs.state === "error") {
      const again = el("button", { class: "btn" }, t("Prepare the 3D house again"));
      again.addEventListener("click", () => { startHouse(); redraw(); });
      card.appendChild(again);
    }
  }
  if (st.walk) {
    const wk = st.walk;
    card.appendChild(el("div", { style: "font-size:12px;line-height:1.5" }, !wk.ok
      ? t("The AR walk did not start: {why}", { why: wk.error === "no_rooms" ? t("The model has no room outline to draw.") : wk.error })
      : wk.aligned
        ? t("The AR walk ran {frames} frames. The house was placed, with a shift of {dx} m and {dy} m and a turn of {deg}°.", { frames: wk.frames, dx: wk.nudge.dx.toFixed(1), dy: wk.nudge.dy.toFixed(1), deg: wk.nudge.deg.toFixed(0) })
        : t("The AR walk ran {frames} frames. The house was not placed.", { frames: wk.frames })));
    if (wk.ok && wk.depthReads) card.appendChild(el("div", { style: "font-size:12px;line-height:1.5" }, t("The depth sensor gave a reading in {n} of the frames.", { n: wk.depthReads })));
    if (wk.ok && wk.saved) card.appendChild(el("div", { style: "font-size:12px;line-height:1.5" }, t("The walk saved {n} calibration points. They are on the Points list with the label \"[AR walk]\".", { n: wk.saved })));
    if (wk.ok && wk.fault) card.appendChild(el("div", { style: "font-size:12px;line-height:1.5" }, t("Fault: {why}", { why: wk.fault })));
  }
  if (st.run) {
    card.appendChild(el("div", { style: "font-size:12px;line-height:1.5" }, st.run.ok
      ? t("{frames} frames, {hz} Hz. Features: {features}.", { frames: st.run.frames, hz: st.run.hz.toFixed(1), features: st.run.features.join(", ") || "-" })
        + " " + (st.run.tracked ? t("The camera tracked the phone.") : t("The camera did not track the phone."))
      : t("The AR session did not start: {why}", { why: st.run.error })));
  }
  if (st.camera) {
    card.appendChild(el("div", { style: "font-size:12px;line-height:1.5" }, st.camera.ok ? t("The camera opened.") : t("The camera did not open: {why}", { why: st.camera.why })));
  }
  if (f) {
    card.appendChild(el("div", { class: "muted", style: "font-size:11px;margin-top:8px" }, t("Send this line:")));
    card.appendChild(el("div", { style: "font-size:11px;font-family:monospace;word-break:break-word;user-select:all" }, reportLine(f, st.run)));
  }
  return card;
}
