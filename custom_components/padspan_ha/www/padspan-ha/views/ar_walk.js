// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The AR walk page (T0389 A317): the house drawn over the phone's camera in an immersive-ar session, so the person sees how
// well the camera's tracking and the house's alignment fit the real walls. The AR session shows only its DOM overlay root,
// so every control of the walk sits in that one element: the plan that takes the two pins, the nudge buttons, the read-out,
// and the exit.
//
// Two parts. The first part has no DOM and no three.js, so node tests it: the state of the walk (the floor, the pins, the
// nudge, the pose), the plan's view, and the faces to draw. The second part builds the overlay and runs the session.
// ar_walk_geometry.js holds the arithmetic of the alignment, and walk_track.py the same arithmetic on the server.
const _fill = (s, v) => s.replace(/\{(\w+)\}/g, (m, k) => (v && Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m));
const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`).catch(() => ({ t: _fill }));
const G = await import(`./ar_walk_geometry.js${new URL(import.meta.url).search}`);
// The one HTML escape (views/util_html.js): it keeps 0 and escapes '.
const { esc } = await import(`./util_html.js${new URL(import.meta.url).search}`);

export const PHONE_FALLBACK_M = 1.4;
export const WALL_HEIGHT_M = 2.4;
export const VIEW_RANGE_M = 1.2;
export const NUDGE_STEPS = { fine: { m: 0.1, deg: 1 }, coarse: { m: 0.5, deg: 5 } };
export const PLAN_W = 320;
export const PLAN_H = 220;
const OPACITY_MIN = 0.1, OPACITY_MAX = 0.9;
export const DEPTH_EVERY_MS = 250;

/** The frame rate over the last second: the returned function takes a frame's time in ms and gives the frames a second. */
export function makeMeter(windowMs = 1000) {
  const times = [];
  return (time) => {
    times.push(time);
    while (times.length > 1 && time - times[0] > windowMs) times.shift();
    return times.length > 1 && time > times[0] ? (times.length - 1) / ((time - times[0]) / 1000) : 0;
  };
}
// The overlay's colours as rgb() values, which the views' ratchet on hex colours does not count.
const GREEN = "rgb(82,183,136)", AMBER = "rgb(245,158,11)", BLUE = "rgb(96,165,250)", MINT = "rgb(159,227,192)";

const isPoly = (g) => g && g.type === "poly" && Array.isArray(g.points_m) && g.points_m.length >= 3;

// ── the state of the walk ──

/** The floors that have a room outline, lowest first: [{id, base, rooms}]. base is null where the model holds no elevation. */
export function floorsOf(rooms, elevations) {
  const seen = new Map();
  for (const g of Object.values(rooms || {})) {
    if (!isPoly(g) || !g.floor_id) continue;
    seen.set(g.floor_id, (seen.get(g.floor_id) || 0) + 1);
  }
  const base = (id) => { const v = (elevations || {})[id]; return typeof v === "number" && Number.isFinite(v) ? v : null; };
  return [...seen.entries()].map(([id, n]) => ({ id, base: base(id), rooms: n }))
    .sort((a, b) => (a.base === null) - (b.base === null) || (a.base ?? 0) - (b.base ?? 0) || (a.id < b.id ? -1 : 1));
}

/** The start of a walk on a model ({room_geometry_m, floor_elevations}). floorKnown: the session's reference space is
 *  `local-floor`, so the floor is at height 0 of the camera's frame. */
export function newWalk(model, floorKnown = true) {
  const rooms = (model && model.room_geometry_m) || {}, elev = (model && model.floor_elevations) || {};
  const floors = floorsOf(rooms, elev);
  const start = floors.find((f) => f.base === 0) || floors[0];
  return { rooms, elev, floors, floorId: start ? start.id : "", floorKnown, pins: G.newPins(), pose: null, tracking: "none",
    opacity: 0.5, step: "fine", panel: "plan", error: "" };
}

export function setFloor(w, id) { return w.floors.some((f) => f.id === id) ? { ...w, floorId: id } : w; }
export function setPanel(w, name) { return { ...w, panel: w.panel === name ? "none" : name }; }
export function setStep(w, name) { return NUDGE_STEPS[name] ? { ...w, step: name } : w; }
export function setOpacity(w, delta) {
  return { ...w, opacity: Math.min(OPACITY_MAX, Math.max(OPACITY_MIN, Math.round((w.opacity + delta) * 100) / 100)) };
}
export function restart(w) { return { ...w, pins: G.newPins(), error: "" }; }

/** The direction that the camera looks in, in the camera frame's (x, z): the quaternion q turns (0, 0, -1). */
export function forwardOf(q) {
  if (!q) return null;
  const { x, y, z, w } = q;
  return [-2 * (x * z + w * y), -(1 - 2 * (x * x + y * y))];
}

/** The direction that the camera looks in, in the camera frame, as a unit [x, y, z]. */
export function forward3(q) {
  if (!q) return null;
  const { x, y, z, w } = q;
  return [-2 * (x * z + w * y), -2 * (y * z - w * x), -(1 - 2 * (x * x + y * y))];
}

/** One frame's pose, or null where the session gave none. pose: {x, y, z, emulated, q, depth}. depth is the distance in metres
 *  that the depth sensor reads at the middle of the view, or null. tracking: none | ok | emulated | lost. */
export function onPose(w, pose) {
  if (!pose) return { ...w, tracking: w.pose ? "lost" : "none" };
  const tracking = pose.emulated ? "emulated" : "ok";
  const depth = typeof pose.depth === "number" && Number.isFinite(pose.depth) && pose.depth > 0 ? pose.depth : null;
  return { ...w, pose: { x: pose.x, y: pose.y, z: pose.z, fwd: forwardOf(pose.q), dir: forward3(pose.q), depth }, tracking,
    depthReads: (w.depthReads || 0) + (depth !== null ? 1 : 0), error: tracking === "ok" && w.error === "need_tracking" ? "" : w.error };
}

/** The distance along a ray to the nearest face, or null. origin and dir are [x, y, z] in the camera frame, dir a unit vector.
 *  A face is four corners of a flat rectangle, as quadsInAr gives them. */
export function rayHit(origin, dir, faces) {
  let best = null;
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (const f of faces) {
    const [c0, c1, , c3] = f.corners, u = sub(c1, c0), v = sub(c3, c0), n = cross(u, v), den = dot(n, dir);
    if (Math.abs(den) < 1e-9) continue;
    const tt = dot(n, sub(c0, origin)) / den;
    if (tt <= 0 || (best !== null && tt >= best)) continue;
    const p = sub([origin[0] + dir[0] * tt, origin[1] + dir[1] * tt, origin[2] + dir[2] * tt], c0);
    const a = dot(p, u) / dot(u, u), b = dot(p, v) / dot(v, v);
    if (a >= 0 && a <= 1 && b >= 0 && b <= 1) best = tt;
  }
  return best;
}

/** The check of the model against the depth sensor: the distance to the wall straight ahead as the sensor reads it, and as the
 *  house says it, drawn with every floor's walls near the camera. {measured, model, diff}, each null where unknown. */
export function aheadCheck(w) {
  const measured = w.pose ? w.pose.depth : null;
  const faces = houseFaces(w);
  const model = w.pose && w.pose.dir && faces.length ? rayHit([w.pose.x, w.pose.y, w.pose.z], w.pose.dir, faces) : null;
  return { measured, model, diff: measured !== null && model !== null ? measured - model : null };
}

/** A tap on the plan at [x, y] (the plan's metres). The first two taps are the pins, and the camera's place at that moment is
 *  the pin's other half. A refused tap keeps the walk and sets `error`. */
export function tapPlan(w, plan) {
  if (w.pins.phase === "aligned") return w;
  if (!w.pose || w.tracking !== "ok") return { ...w, error: "need_tracking" };
  const zBase = typeof w.elev[w.floorId] === "number" ? w.elev[w.floorId] : 0;
  const floorY = w.floorKnown ? 0 : w.pose.y - PHONE_FALLBACK_M;
  const pins = G.tapPin(w.pins, plan, [w.pose.x, w.pose.z], zBase, floorY);
  return { ...w, pins, error: pins.error };
}

/** A nudge of the house: left, right, up, down (on the plan) or cw, ccw (a turn about the first pin). */
export function nudgeBy(w, dir) {
  if (w.pins.phase !== "aligned") return w;
  const s = NUDGE_STEPS[w.step];
  const d = { left: [-s.m, 0, 0], right: [s.m, 0, 0], up: [0, -s.m, 0], down: [0, s.m, 0], cw: [0, 0, s.deg], ccw: [0, 0, -s.deg] }[dir];
  return d ? { ...w, pins: G.nudge(w.pins, ...d) } : w;
}

/** The camera in the house's metres: [x, y, z], or null before the alignment or without a pose. */
export function here(w) {
  const al = G.currentAlignment(w.pins);
  return al && w.pose ? G.toHouse(al, w.pose.x, w.pose.y, w.pose.z) : null;
}

/** The direction the camera looks in, on the plan: a unit [dx, dy], or null. */
export function headingOnPlan(w) {
  const al = G.currentAlignment(w.pins);
  if (!al || !w.pose || !w.pose.fwd) return null;
  const [fx, fz] = w.pose.fwd, n = Math.hypot(fx, fz);
  if (n < 1e-6) return null;
  return [(al.cos * fx - al.sin * fz) / n, (al.sin * fx + al.cos * fz) / n];
}

/** What the page tells the person now: a code that the overlay turns into words. */
export function stageOf(w) {
  if (w.tracking !== "ok") return w.tracking === "lost" ? "lost" : "wait_tracking";
  if (w.pins.phase === "pin1") return "tap_first";
  if (w.pins.phase === "pin2") return w.pins.error || "tap_second";
  return "aligned";
}

/** The walls to draw, in the camera's frame: the faces within VIEW_RANGE_M of the camera's height, so the floors above and
 *  below do not clutter the view. Empty before the alignment. */
export function houseFaces(w) {
  const al = G.currentAlignment(w.pins), h = here(w);
  if (!al || !h) return [];
  const anyBase = w.floors.some((f) => f.base !== null);
  const bases = {};
  for (const f of w.floors) bases[f.id] = f.base !== null ? f.base : (anyBase ? undefined : 0);
  const quads = G.wallQuads(w.rooms, bases, WALL_HEIGHT_M).filter((q) => q.z1 >= h[2] - VIEW_RANGE_M && q.z0 <= h[2] + VIEW_RANGE_M);
  return G.quadsInAr(al, quads);
}

/** The buffers of faces for WebGL: triangles for the fill and segments for the edges, in the camera's frame. */
export function faceBuffers(faces) {
  const tri = new Float32Array(faces.length * 18), seg = new Float32Array(faces.length * 24);
  faces.forEach((f, i) => {
    const c = f.corners;
    [0, 1, 2, 0, 2, 3].forEach((k, j) => tri.set(c[k], i * 18 + j * 3));
    [0, 1, 1, 2, 2, 3, 3, 0].forEach((k, j) => seg.set(c[k], i * 24 + j * 3));
  });
  return { tri, seg };
}

// ── the plan that takes the pins ──

/** The view of one floor's outlines in a w by h pixel box: {s, ox, oy, minX, minY}, or null where the floor has no outline. */
export function planView(rooms, floorId, w = PLAN_W, h = PLAN_H, pad = 8) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const g of Object.values(rooms || {})) {
    if (!isPoly(g) || g.floor_id !== floorId) continue;
    for (const [x, y] of g.points_m) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  }
  if (!Number.isFinite(x0)) return null;
  const sx = (w - 2 * pad) / Math.max(x1 - x0, 1e-6), sy = (h - 2 * pad) / Math.max(y1 - y0, 1e-6), s = Math.min(sx, sy);
  return { s, minX: x0, minY: y0, ox: pad + ((w - 2 * pad) - (x1 - x0) * s) / 2, oy: pad + ((h - 2 * pad) - (y1 - y0) * s) / 2, w, h };
}
export const toPx = (v, x, y) => [v.ox + (x - v.minX) * v.s, v.oy + (y - v.minY) * v.s];
export const toPlan = (v, px, py) => [v.minX + (px - v.ox) / v.s, v.minY + (py - v.oy) / v.s];

/** A tap on an svg that shows a W by H box with `meet` fitting, in a rect on the screen, as a point of that box. */
export function tapToBox(rect, W, H, clientX, clientY) {
  const s = Math.min(rect.width / W, rect.height / H);
  return [(clientX - rect.left - (rect.width - W * s) / 2) / s, (clientY - rect.top - (rect.height - H * s) / 2) / s];
}

/** The plan as svg text: the floor's outlines, the pins, and the camera with its heading. */
export function planSvg(w) {
  const v = planView(w.rooms, w.floorId);
  if (!v) return "";
  const parts = [];
  for (const [room, g] of Object.entries(w.rooms)) {
    if (!isPoly(g) || g.floor_id !== w.floorId) continue;
    const d = g.points_m.map(([x, y], i) => `${i ? "L" : "M"}${toPx(v, x, y).map((n) => n.toFixed(1)).join(" ")}`).join("") + "Z";
    parts.push(`<path d="${d}" fill="rgba(82,183,136,.18)" stroke="${MINT}" stroke-width="1"><title>${esc(room)}</title></path>`);
  }
  const mark = (q, label) => { const [x, y] = toPx(v, q[0], q[1]); parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="7" fill="${AMBER}" stroke="#fff"/><text x="${x.toFixed(1)}" y="${(y + 4).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="#000">${label}</text>`); };
  if (w.pins.q1) mark(w.pins.q1, "1");
  if (w.pins.q2) mark(w.pins.q2, "2");
  const h = here(w);
  if (h) {
    const [x, y] = toPx(v, h[0], h[1]);
    const d = headingOnPlan(w);
    if (d) parts.push(`<line x1="${x.toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + d[0] * 16).toFixed(1)}" y2="${(y + d[1] * 16).toFixed(1)}" stroke="${BLUE}" stroke-width="3"/>`);
    parts.push(`<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${BLUE}" stroke="#fff"/>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${PLAN_W} ${PLAN_H}" width="100%" height="100%" preserveAspectRatio="xMidYMid meet">${parts.join("")}</svg>`;
}

// ── the overlay ──

const STAGE_TEXT = {
  wait_tracking: () => t("Wait for the camera to track the phone. Move the phone slowly."),
  lost: () => t("The camera lost track. Move the phone slowly until it finds the room again."),
  tap_first: () => t("Stand still and tap your place on the plan."),
  tap_second: () => t("Walk at least 2 m, stand still, and tap your new place on the plan."),
  pins_too_close: () => t("The two places are less than 1 m apart. Walk further and tap again."),
  pins_disagree: () => t("The camera's walk and the plan's distance differ by more than 15%. Tap the second place again, or restart the pins."),
  aligned: () => t("The house is placed. A wall of the house that lies off the real wall shows the error. Nudge the house until they fit."),
};
const TRACK_TEXT = {
  none: () => t("No tracking yet"), ok: () => t("Tracking"), emulated: () => t("Tracking (estimated)"), lost: () => t("Tracking lost"),
};

const BTN = "padding:10px 12px;font-size:15px;border-radius:8px;border:1px solid rgba(255,255,255,.5);background:rgba(20,30,40,.75);color:#fff;touch-action:manipulation";

/** The overlay as DOM, with the walk's handlers: h = {onTap(plan), onAction(name, arg)}. {root, update(w)}. doc is a document. */
export function buildHud(doc, h) {
  const mk = (tag, style, text) => { const n = doc.createElement(tag); if (style) n.style.cssText = style; if (text !== undefined) n.textContent = text; return n; };
  const button = (label, fn, style = "") => { const b = mk("button", BTN + style, label); b.addEventListener("click", fn); return b; };
  const root = mk("div", "position:fixed;inset:0;display:flex;flex-direction:column;justify-content:space-between;font:14px system-ui,sans-serif;color:#fff;pointer-events:none;padding:env(safe-area-inset-top,0px) 8px env(safe-area-inset-bottom,0px)");
  // The overlay's touches must not also select in the AR scene.
  root.addEventListener("beforexrselect", (e) => e.preventDefault());
  const solid = "pointer-events:auto;background:rgba(0,0,0,.6);border-radius:10px;padding:8px;";

  const top = mk("div", solid + "margin-top:8px");
  const status = mk("div", "font-weight:600;line-height:1.35", "");
  const track = mk("div", "font-size:12px;opacity:.85;margin-top:2px", "");
  const ahead = mk("div", "font-size:12px;opacity:.85;margin-top:2px", "");
  const fault = mk("div", "font-size:12px;margin-top:2px;color:rgb(252,165,165)", "");
  // What the session did, for a person who reads out a problem: the frames and the last events, in the overlay itself.
  const logBox = mk("div", "font:10px monospace;white-space:pre-wrap;opacity:.8;margin-top:4px", "");
  const bar = mk("div", "display:flex;gap:6px;flex-wrap:wrap;margin-top:8px");
  const btnPlan = button(t("Plan"), () => h.onAction("panel", "plan"));
  const btnNudge = button(t("Nudge"), () => h.onAction("panel", "nudge"));
  bar.appendChild(btnPlan); bar.appendChild(btnNudge);
  bar.appendChild(button(t("Fainter"), () => h.onAction("opacity", -0.1)));
  bar.appendChild(button(t("Stronger"), () => h.onAction("opacity", 0.1)));
  bar.appendChild(button(t("Restart pins"), () => h.onAction("restart")));
  bar.appendChild(button(t("Exit AR"), () => h.onAction("exit"), ";border-color:rgb(248,113,113)"));
  top.appendChild(status); top.appendChild(track); top.appendChild(ahead); top.appendChild(fault); top.appendChild(logBox); top.appendChild(bar);

  const bottom = mk("div", "");
  const planBox = mk("div", solid + "margin-bottom:8px");
  const floors = mk("div", "display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px");
  const planArea = mk("div", `height:${PLAN_H}px;max-height:38vh;touch-action:manipulation`);
  planArea.addEventListener("click", (ev) => {
    if (!planArea.__view) return;
    const rect = planArea.getBoundingClientRect();
    const [bx, by] = tapToBox(rect, PLAN_W, PLAN_H, ev.clientX, ev.clientY);
    h.onTap(toPlan(planArea.__view, bx, by));
  });
  planBox.appendChild(floors); planBox.appendChild(planArea);

  const nudgeBox = mk("div", solid + "margin-bottom:8px");
  const grid = mk("div", "display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-width:260px;margin:0 auto");
  const cell = (label, dir) => button(label, () => h.onAction("nudge", dir));
  [["⟲", "ccw"], ["▲", "up"], ["⟳", "cw"], ["◀", "left"], ["", ""], ["▶", "right"]].forEach(([l, d]) => (d ? grid.appendChild(cell(l, d)) : grid.appendChild(mk("div"))));
  grid.appendChild(mk("div")); grid.appendChild(cell("▼", "down")); grid.appendChild(mk("div"));
  const steps = mk("div", "display:flex;gap:6px;justify-content:center;margin-top:8px");
  const btnFine = button(t("Fine steps"), () => h.onAction("step", "fine"));
  const btnCoarse = button(t("Coarse steps"), () => h.onAction("step", "coarse"));
  steps.appendChild(btnFine); steps.appendChild(btnCoarse);
  const nudged = mk("div", "text-align:center;font-size:12px;opacity:.85;margin-top:6px", "");
  nudgeBox.appendChild(grid); nudgeBox.appendChild(steps); nudgeBox.appendChild(nudged);
  bottom.appendChild(planBox); bottom.appendChild(nudgeBox);
  root.appendChild(top); root.appendChild(bottom);

  let floorKey = "";
  const update = (w) => {
    const stage = stageOf(w);
    status.textContent = STAGE_TEXT[stage]();
    const hr = here(w);
    track.textContent = TRACK_TEXT[w.tracking]() + (hr ? "  ·  " + t("x {x} m, y {y} m, height {z} m", { x: hr[0].toFixed(2), y: hr[1].toFixed(2), z: hr[2].toFixed(2) }) : "");
    track.textContent += "  ·  " + t("{n} Hz", { n: (w.hz || 0).toFixed(0) });
    fault.textContent = w.fault ? t("Fault: {why}", { why: w.fault }) : "";
    logBox.textContent = [w.beat || "", ...(w.log || [])].filter(Boolean).join("\n");
    ahead.style.display = w.depthOn ? "block" : "none";
    const ck = aheadCheck(w);
    ahead.textContent = ck.measured === null ? t("Depth: no reading")
      : ck.model === null ? t("Wall ahead: {m} m measured", { m: ck.measured.toFixed(2) })
        : t("Wall ahead: {m} m measured, {h} m in the house, {d} m apart", { m: ck.measured.toFixed(2), h: ck.model.toFixed(2), d: Math.abs(ck.diff).toFixed(2) });
    planBox.style.display = w.panel === "plan" ? "block" : "none";
    nudgeBox.style.display = w.panel === "nudge" && w.pins.phase === "aligned" ? "block" : "none";
    nudged.textContent = t("Shift {dx} m, {dy} m, turn {deg}°", { dx: w.pins.dx.toFixed(1), dy: w.pins.dy.toFixed(1), deg: w.pins.deg.toFixed(0) });
    btnFine.style.borderColor = w.step === "fine" ? GREEN : "rgba(255,255,255,.5)";
    btnCoarse.style.borderColor = w.step === "coarse" ? GREEN : "rgba(255,255,255,.5)";
    const key = w.floors.map((f) => f.id).join("|") + "#" + w.floorId;
    if (key !== floorKey) {
      floorKey = key;
      floors.textContent = "";
      if (w.floors.length > 1) for (const f of w.floors) floors.appendChild(button(f.id, () => h.onAction("floor", f.id), f.id === w.floorId ? `;border-color:${GREEN}` : ""));
    }
    if (w.panel === "plan") {
      planArea.__view = planView(w.rooms, w.floorId);
      // The svg is written again only when it changed: a write each 200 ms makes the browser lay the overlay out again.
      const svg = planSvg(w);
      if (svg !== planArea.__svg) { planArea.__svg = svg; planArea.innerHTML = svg; }
    }
  };
  return { root, update };
}

// ── the drawing: plain WebGL on the session's own layer ──
// The walk page draws with a few lines of WebGL on the layer that the session gives, as the AR test does, and with no
// three.js. A first version that used three.js froze the camera about a second after the start on a phone, and the cause
// was not found. The AR test's own path ran at 28.7 Hz on the same phone (T0389 A322).
const VERT = "attribute vec3 aPos; uniform mat4 uProj; uniform mat4 uView; void main() { gl_Position = uProj * uView * vec4(aPos, 1.0); }";
const FRAG = "precision mediump float; uniform vec4 uColor; void main() { gl_FragColor = vec4(uColor.rgb * uColor.a, uColor.a); }";
const FILL_RGB = [0.32, 0.72, 0.53], EDGE_RGBA = [0.91, 1.0, 0.95, 0.9];

/** The house's faces and edges as WebGL draws: setFaces takes the buffers of faceBuffers, draw clears the layer to nothing (so
 *  the camera shows) and draws the faces, then the edges, in each view of the frame. The colours are premultiplied by their alpha. */
export function makeGlDrawer(gl) {
  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`program: ${gl.getProgramInfoLog(prog)}`);
  const loc = { pos: gl.getAttribLocation(prog, "aPos"), proj: gl.getUniformLocation(prog, "uProj"),
    view: gl.getUniformLocation(prog, "uView"), color: gl.getUniformLocation(prog, "uColor") };
  const bufs = { tri: gl.createBuffer(), seg: gl.createBuffer() }, counts = { tri: 0, seg: 0 };
  const upload = (name, data) => { gl.bindBuffer(gl.ARRAY_BUFFER, bufs[name]); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW); counts[name] = data.length / 3; };
  return {
    setFaces(tri, seg) { upload("tri", tri); upload("seg", seg); },
    draw(layer, views, opacity) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      if (!counts.tri && !counts.seg) return;
      gl.useProgram(prog);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.enableVertexAttribArray(loc.pos);
      for (const view of views) {
        const vp = layer.getViewport(view);
        gl.viewport(vp.x, vp.y, vp.width, vp.height);
        gl.uniformMatrix4fv(loc.proj, false, view.projectionMatrix);
        gl.uniformMatrix4fv(loc.view, false, view.transform.inverse.matrix);
        for (const [name, mode, rgba] of [["tri", gl.TRIANGLES, [...FILL_RGB, opacity]], ["seg", gl.LINES, EDGE_RGBA]]) {
          if (!counts[name]) continue;
          gl.bindBuffer(gl.ARRAY_BUFFER, bufs[name]);
          gl.vertexAttribPointer(loc.pos, 3, gl.FLOAT, false, 0, 0);
          gl.uniform4f(loc.color, rgba[0], rgba[1], rgba[2], rgba[3]);
          gl.drawArrays(mode, 0, counts[name]);
        }
      }
    },
    dispose() { gl.deleteBuffer(bufs.tri); gl.deleteBuffer(bufs.seg); gl.deleteProgram(prog); },
  };
}

/** The AR walk. env: {win, nav, model, depth, sessionOptions(root)}. It asks for the session first, in the tap that started it,
 *  because a session needs that tap. Resolves {ok, frames, aligned, nudge, ...} when the person leaves, or {ok: false, error}. */
export async function startArWalk(env) {
  const doc = env.win.document;
  let w = { ...newWalk(env.model, true), depthOn: !!env.depth, hz: 0, fault: "" };
  if (!w.floors.length) return { ok: false, error: "no_rooms" };
  let session = null, frames = 0, done = false, finish = () => {};
  const ended = new Promise((resolve) => { finish = resolve; });
  const act = (name, arg) => {
    if (name === "exit") { if (session) session.end().catch(() => {}); return; }
    if (name === "panel") w = setPanel(w, arg);
    else if (name === "opacity") w = setOpacity(w, arg);
    else if (name === "restart") w = restart(w);
    else if (name === "nudge") w = nudgeBy(w, arg);
    else if (name === "step") w = setStep(w, arg);
    else if (name === "floor") w = setFloor(w, arg);
    hud.update(w);
  };
  const hud = buildHud(doc, { onTap: (plan) => { w = tapPlan(w, plan); hud.update(w); }, onAction: act });
  hud.update(w);
  doc.body.appendChild(hud.root);
  try { session = await env.nav.xr.requestSession("immersive-ar", env.sessionOptions(hud.root)); }
  catch (e) { hud.root.remove(); return { ok: false, error: String((e && e.message) || e) }; }

  // The log: what the session did and when, kept in the walk's state and shown in the overlay. A timer, apart from the frame
  // loop, shows how many frames came and how long ago the last one was, so a loop that stopped shows as a number.
  const born = Date.now(), logLines = [];
  let lastFrameAt = 0;
  const log = (msg) => {
    logLines.push(`${((Date.now() - born) / 1000).toFixed(1)}s ${msg}`);
    if (logLines.length > 60) logLines.splice(4, 1);          // the first lines (the session, the features, the context) stay
    w = { ...w, log: logLines.length <= 10 ? logLines.slice() : [...logLines.slice(0, 4), "…", ...logLines.slice(-5)] };
  };
  const beat = env.win.setInterval ? env.win.setInterval(() => {
    w = { ...w, beat: t("{n} frames, last frame {ms} ms ago", { n: frames, ms: lastFrameAt ? Date.now() - lastFrameAt : "-" }) };
    try { hud.update(w); } catch (_e) { /* the overlay is gone */ }
  }, 500) : null;
  const onWinError = (ev) => log(`error: ${(ev && ev.message) || "?"}`);
  const onReject = (ev) => log(`rejected: ${String((ev && ev.reason && ev.reason.message) || (ev && ev.reason) || "?")}`);
  if (env.win.addEventListener) { env.win.addEventListener("error", onWinError); env.win.addEventListener("unhandledrejection", onReject); }
  const cleanup = () => {
    if (beat !== null && env.win.clearInterval) env.win.clearInterval(beat);
    if (env.win.removeEventListener) { env.win.removeEventListener("error", onWinError); env.win.removeEventListener("unhandledrejection", onReject); }
  };
  session.addEventListener("end", () => { log("session ended"); done = true; finish(); });
  session.addEventListener("visibilitychange", () => log(`visibility ${session.visibilityState}`));
  log(`session started, features ${Array.from(session.enabledFeatures || []).join(",") || "none"}`);

  let drawer = null;
  try {
    // The context is made XR compatible when it is made, as in the AR test that ran at 28.7 Hz on a phone.
    const canvas = doc.createElement("canvas");
    const gl = canvas.getContext("webgl", { xrCompatible: true, alpha: true, antialias: true, depth: true });
    if (!gl) throw new Error("no webgl context");
    if (gl.makeXRCompatible) await gl.makeXRCompatible();
    canvas.addEventListener("webglcontextlost", () => log("WEBGL CONTEXT LOST"));
    canvas.addEventListener("webglcontextrestored", () => log("webgl context restored"));
    session.updateRenderState({ baseLayer: new env.win.XRWebGLLayer(session, gl) });
    let space = null, spaceKind = "";
    for (const kind of ["local-floor", "local", "viewer"]) {
      try { space = await session.requestReferenceSpace(kind); spaceKind = kind; break; } catch (_e) { /* the next kind */ }
    }
    if (!space) throw new Error("no reference space");
    w = { ...w, floorKnown: spaceKind === "local-floor" };
    log(`reference space ${spaceKind}`);
    drawer = makeGlDrawer(gl);
    let key = "", lastHud = 0, lastDepth = -1e9, depth = null;
    const meter = makeMeter();
    const step = (time, frame) => {
      frames += 1;
      lastFrameAt = Date.now();
      if (frames === 1) log("first frame");
      w = { ...w, hz: meter(time) };
      const vp = frame.getViewerPose(space);
      const p = vp ? vp.transform.position : null;
      // The depth sensor is read only when the person asked for it, and four times a second at most.
      if (w.depthOn && time - lastDepth >= DEPTH_EVERY_MS) {
        lastDepth = time;
        depth = null;
        try {
          const di = vp && vp.views && vp.views[0] && frame.getDepthInformation ? frame.getDepthInformation(vp.views[0]) : null;
          if (di) depth = di.getDepthInMeters(0.5, 0.5);
        } catch (_e) { /* the view gives no depth in this frame */ }
      }
      const before = w.tracking;
      w = onPose(w, p ? { x: p.x, y: p.y, z: p.z, emulated: !!vp.emulatedPosition, q: vp.transform.orientation, depth } : null);
      if (w.tracking !== before) log(`tracking ${w.tracking}`);
      const al = G.currentAlignment(w.pins), h = here(w);
      const k = al && h ? [al.cos, al.sin, al.q0x, al.q0y, al.p0x, al.p0z, al.zBase, al.floorY].map((n) => n.toFixed(3)).join(",") + "|" + Math.round(h[2] / 0.5) : "";
      if (k !== key) {
        key = k;
        const { tri, seg } = k ? faceBuffers(houseFaces(w)) : { tri: new Float32Array(0), seg: new Float32Array(0) };
        drawer.setFaces(tri, seg);
      }
      drawer.draw(session.renderState.baseLayer, vp ? vp.views : [], w.opacity);
      if (time - lastHud > 200) { lastHud = time; hud.update(w); }
    };
    // The next frame is asked for first, so that a fault in this one cannot end the loop. A fault is kept, shown in the
    // overlay, and the next frame runs.
    const onFrame = (time, frame) => {
      if (done) return;
      session.requestAnimationFrame(onFrame);
      try { step(time, frame); } catch (e) {
        const was = w.fault;
        w = { ...w, fault: String((e && e.message) || e) };
        if (w.fault !== was) log(`fault: ${w.fault}`);
        try { hud.update(w); } catch (_e) { /* the overlay is not drawn this frame */ }
      }
    };
    session.requestAnimationFrame(onFrame);
  } catch (e) {
    cleanup();
    try { await session.end(); } catch (_e) { /* ended already */ }
    if (drawer) { try { drawer.dispose(); } catch (_e) { /* freed already */ } }
    hud.root.remove();
    return { ok: false, error: String((e && e.message) || e) };
  }
  await ended;
  cleanup();
  try { drawer.dispose(); } catch (_e) { /* freed already */ }
  hud.root.remove();
  return { ok: true, frames, fault: w.fault || "", depthReads: w.depthReads || 0, aligned: w.pins.phase === "aligned", nudge: { dx: w.pins.dx, dy: w.pins.dy, deg: w.pins.deg } };
}
