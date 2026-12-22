// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The AR walk page (views/ar_walk.js, T0389 A317): the state of the walk, the plan's view, the faces to draw, the overlay
// that holds every control, and a whole session on a fake XR and a fake WebGL.
//
// usage: ar_walk.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [WWW] = process.argv.slice(2);
const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const W = await import(pathToFileURL(join(WWW, "views", "ar_walk.js")).href);
const near = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);

const rect = (id, pts) => ({ floor_id: id, type: "poly", points_m: pts });
const MODEL = {
  room_geometry_m: {
    Hall: rect("down", [[0, 0], [4, 0], [4, 3], [0, 3]]),
    Kitchen: rect("down", [[4, 0], [7, 0], [7, 3], [4, 3]]),
    Loft: rect("up", [[0, 0], [4, 0], [4, 3], [0, 3]]),
    Dot: { floor_id: "down", type: "poly", points_m: [[0, 0], [1, 1]] },
  },
  floor_elevations: { down: 0, up: 2.9 },
};
const pose = (x, y, z, extra = {}) => ({ x, y, z, emulated: false, q: { x: 0, y: 0, z: 0, w: 1 }, ...extra });

// ── the floors and the start ──
check("the floors are the ones with an outline, lowest first", JSON.stringify(W.floorsOf(MODEL.room_geometry_m, MODEL.floor_elevations).map((f) => [f.id, f.base, f.rooms])) === JSON.stringify([["down", 0, 2], ["up", 2.9, 1]]));
check("a floor with no elevation goes last", W.floorsOf({ A: rect("x", [[0, 0], [1, 0], [1, 1]]), B: rect("y", [[0, 0], [1, 0], [1, 1]]) }, { y: -1 })[0].id === "y");
let w = W.newWalk(MODEL);
check("the walk starts on the floor at elevation 0, with no pin and no tracking", w.floorId === "down" && w.pins.phase === "pin1" && w.tracking === "none" && w.opacity === 0.5, w);
check("a floor can be picked, and an unknown one is refused", W.setFloor(w, "up").floorId === "up" && W.setFloor(w, "none").floorId === "down");
check("the opacity steps and stays between 0.1 and 0.9", W.setOpacity(w, 0.1).opacity === 0.6 && W.setOpacity(w, -1).opacity === 0.1 && W.setOpacity(w, 1).opacity === 0.9);
check("a panel button toggles its panel", W.setPanel(w, "plan").panel === "none" && W.setPanel(w, "nudge").panel === "nudge");

// ── the pose ──
check("a pose of the session is tracking", W.onPose(w, pose(0, 1.4, 0)).tracking === "ok");
check("an emulated pose is not tracking", W.onPose(w, pose(0, 1.4, 0, { emulated: true })).tracking === "emulated");
check("no pose at the start is none, and after a pose it is lost", W.onPose(w, null).tracking === "none" && W.onPose(W.onPose(w, pose(0, 1.4, 0)), null).tracking === "lost");
check("the camera looks down -z with no turn", near(W.forwardOf({ x: 0, y: 0, z: 0, w: 1 }), [0, -1]));
const q90 = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
check("a quarter turn about the vertical turns the view to -x", near(W.forwardOf(q90), [-1, 0]), W.forwardOf(q90));

// ── the pins ──
let s = W.tapPlan(w, [1, 1]);
check("a tap before the camera tracks is refused and says why", s.error === "need_tracking" && s.pins.phase === "pin1", s);
s = W.onPose(s, pose(0, 1.4, 0));
check("the refusal clears when the tracking comes", s.error === "" && W.stageOf(s) === "tap_first", s);
s = W.tapPlan(s, [1, 1]);
check("the first tap keeps the camera's place and the plan's place", s.pins.phase === "pin2" && s.pins.p1[0] === 0 && s.pins.q1[0] === 1 && W.stageOf(s) === "tap_second", s.pins);
const sClose = W.tapPlan(W.onPose(s, pose(0.3, 1.4, 0)), [1.3, 1]);
check("a second pin that is too close says why and stays", sClose.pins.phase === "pin2" && W.stageOf(sClose) === "pins_too_close", sClose.pins);
const sFar = W.tapPlan(W.onPose(s, pose(2, 1.4, 0)), [5, 1]);
check("a second pin that disagrees says why and stays", W.stageOf(sFar) === "pins_disagree", sFar.pins);
s = W.tapPlan(W.onPose(s, pose(2, 1.4, 0)), [3, 1]);
check("the second tap aligns", s.pins.phase === "aligned" && W.stageOf(s) === "aligned" && s.error === "");
check("the camera is in the house's metres, with the height from the floor", near(W.here(s), [3, 1, 1.4]), W.here(s));
check("a third tap changes nothing", W.tapPlan(s, [2, 2]) === s);
check("with no turn between the frames, looking to -z is looking to -y on the plan", near(W.headingOnPlan(s), [0, -1]), W.headingOnPlan(s));
const twoPins = (start, y) => W.tapPlan(W.onPose(W.tapPlan(W.onPose(start, pose(0, y, 0)), [1, 1]), pose(2, y, 0)), [3, 1]);
const upstairs = twoPins(W.setFloor(w, "up"), 1.4);
check("a pin on the upper floor puts the house's height at that floor's elevation", near(W.here(upstairs), [3, 1, 4.3]), W.here(upstairs));
const noFloor = twoPins(W.newWalk(MODEL, false), 1.0);
check("with no known floor the floor is the phone's height less a hand's height", near(W.here(noFloor), [3, 1, W.PHONE_FALLBACK_M]), W.here(noFloor));

// ── the nudge ──
let n = W.nudgeBy(s, "right");
check("a nudge moves the house on the plan by the step", near([n.pins.dx, n.pins.dy], [0.1, 0]) && near(W.here(n).slice(0, 2), [3.1, 1]), W.here(n));
check("coarse steps are larger", W.nudgeBy(W.setStep(s, "coarse"), "down").pins.dy === 0.5 && W.nudgeBy(W.setStep(s, "coarse"), "cw").pins.deg === 5);
check("up on the page is a smaller y of the plan", W.nudgeBy(s, "up").pins.dy === -0.1);
check("a nudge before the alignment does nothing", W.nudgeBy(w, "left") === w);
check("restart goes back to pin 1", W.restart(s).pins.phase === "pin1");

// ── the faces ──
check("no faces before the alignment", W.houseFaces(W.onPose(w, pose(0, 1.4, 0))).length === 0);
const faces = W.houseFaces(s);
check("the faces are the walls of the floor that the camera is on", faces.length === 8 && faces.every((f) => ["Hall", "Kitchen"].includes(f.room)), faces.map((f) => f.room));
const high = W.onPose(s, pose(2, 4.0, 0));
check("a camera on the upper floor sees the upper walls, not the lower", W.houseFaces(high).every((f) => f.room === "Loft") && W.houseFaces(high).length === 4, W.houseFaces(high).map((f) => f.room));
const buf = W.faceBuffers(faces);
check("two triangles and four edges for each face", buf.tri.length === faces.length * 18 && buf.seg.length === faces.length * 24);
check("the buffers hold the face's corners", near(Array.from(buf.tri.slice(0, 3)), faces[0].corners[0]) && near(Array.from(buf.seg.slice(3, 6)), faces[0].corners[1]));

// ── the depth check ──
check("the camera looks down -z in 3D with no turn", near(W.forward3({ x: 0, y: 0, z: 0, w: 1 }), [0, 0, -1]));
check("a quarter turn about the vertical looks to -x in 3D", near(W.forward3(q90), [-1, 0, 0], 1e-9), W.forward3(q90));
check("tilted up by 90 degrees the camera looks up", near(W.forward3({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }), [0, 1, 0], 1e-9), W.forward3({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }));
const wall = { corners: [[-1, 0, -2], [1, 0, -2], [1, 2, -2], [-1, 2, -2]] };
check("a ray to a face gives its distance", Math.abs(W.rayHit([0, 1, 0], [0, 0, -1], [wall]) - 2) < 1e-9);
check("a ray past the face's edge, away from it, or parallel to it gives none", W.rayHit([0, 1, 0], [0.9701, 0, -0.2425], [wall]) === null && W.rayHit([0, 1, 0], [0, 0, 1], [wall]) === null && W.rayHit([0, 1, 0], [1, 0, 0], [wall]) === null);
check("the nearest of two faces wins", Math.abs(W.rayHit([0, 1, 0], [0, 0, -1], [{ corners: wall.corners.map(([x, y, z]) => [x, y, z - 3]) }, wall]) - 2) < 1e-9);
check("the depth of a pose is kept, and a reading that is not a distance is dropped", W.onPose(w, { ...pose(0, 1.4, 0), depth: 2.5 }).pose.depth === 2.5 && W.onPose(w, { ...pose(0, 1.4, 0), depth: NaN }).pose.depth === null && W.onPose(w, { ...pose(0, 1.4, 0), depth: 0 }).pose.depth === null);
check("the walk counts the frames that gave a depth", W.onPose(W.onPose(w, { ...pose(0, 1.4, 0), depth: 2 }), { ...pose(0, 1.4, 0), depth: 2 }).depthReads === 2 && W.onPose(w, pose(0, 1.4, 0)).depthReads === 0);
let ck = W.aheadCheck(W.onPose(s, { ...pose(2, 1.4, 0), depth: 1.05 }));
check("the wall ahead is 1 m in the house, and the sensor's 1.05 m is 0.05 m apart", ck.measured === 1.05 && Math.abs(ck.model - 1) < 1e-9 && Math.abs(ck.diff - 0.05) < 1e-9, ck);
ck = W.aheadCheck(W.onPose(s, pose(2, 1.4, 0)));
check("with no depth reading there is a model distance and no difference", ck.measured === null && Math.abs(ck.model - 1) < 1e-9 && ck.diff === null, ck);
ck = W.aheadCheck(W.onPose(w, { ...pose(0, 1.4, 0), depth: 3 }));
check("before the alignment there is the sensor's distance only", ck.measured === 3 && ck.model === null && ck.diff === null, ck);

// ── the frame meter ──
{
  const m = W.makeMeter();
  const rates = [0, 100, 200, 300, 400].map((t) => m(t));
  check("the meter gives the frames a second over the last second", rates[0] === 0 && Math.abs(rates[4] - 10) < 1e-9, rates);
  const slow = W.makeMeter();
  [0, 500, 1000, 3000].forEach((t) => slow(t));
  check("the meter forgets frames older than a second", Math.abs(slow(3500) - 2) < 1e-9);
}

// ── the plan ──
const v = W.planView(MODEL.room_geometry_m, "down", 320, 220, 8);
check("the plan fits the box and keeps the shape", v && Math.abs(v.s - Math.min(304 / 7, 204 / 3)) < 1e-9, v);
const px = W.toPx(v, 3.5, 1.5), back = W.toPlan(v, px[0], px[1]);
check("a point goes to the box and back", near(back, [3.5, 1.5], 1e-9), back);
check("a floor with no outline has no plan", W.planView(MODEL.room_geometry_m, "cellar") === null && W.planSvg({ ...w, floorId: "cellar" }) === "");
const svg = W.planSvg(s);
check("the plan's svg holds the rooms, both pins and the camera", /Hall/.test(svg) && /Kitchen/.test(svg) && />1</.test(svg) && />2</.test(svg) && /rgb\(96,165,250\)/.test(svg) && !/Loft/.test(svg), svg.slice(0, 200));
check("a room's name is escaped in the svg", /&lt;b&gt;/.test(W.planSvg({ ...w, rooms: { "<b>": rect("down", [[0, 0], [1, 0], [1, 1]]) }, floorId: "down" })));
const r = { left: 10, top: 20, width: 640, height: 220 };
check("a tap in a wider rect leaves out the side bands of the fit", near(W.tapToBox(r, 320, 220, 10 + 160 + 100, 20 + 50), [100, 50], 1e-9), W.tapToBox(r, 320, 220, 10 + 160 + 100, 20 + 50));
check("a tap in a taller rect leaves out the top band of the fit", near(W.tapToBox({ left: 0, top: 0, width: 320, height: 440 }, 320, 220, 50, 110 + 30), [50, 30], 1e-9));
check("a tap in a rect of twice the size is halved", near(W.tapToBox({ left: 0, top: 0, width: 640, height: 440 }, 320, 220, 100, 60), [50, 30], 1e-9));

// ── the overlay, on a fake document ──
class FakeNode {
  constructor(tag) { this.tag = tag; this.style = { cssText: "" }; this.children = []; this.listeners = {}; this.textContentValue = ""; this.innerHTML = ""; this.parent = null; }
  set textContent(v) { this.textContentValue = String(v); this.children = []; }
  get textContent() { return this.textContentValue; }
  appendChild(c) { c.parent = this; this.children.push(c); return c; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  fire(type, ev = {}) { (this.listeners[type] || []).forEach((fn) => fn({ preventDefault() { ev.prevented = true; }, ...ev })); return ev; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; }
  getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 220 }; }
  getContext(kind, attrs) { this.asked = { kind, attrs }; this.gl = this.glFactory(); return this.gl; }
}
const fakeDoc = ({ makeGl = () => ({ fakeGl: true }) } = {}) => {
  const d = { canvases: [], createElement: (tag) => { const n = new FakeNode(tag); if (tag === "canvas") { n.glFactory = makeGl; d.canvases.push(n); } return n; }, body: new FakeNode("body") };
  return d;
};
const find = (node, pred, out = []) => { if (pred(node)) out.push(node); node.children.forEach((c) => find(c, pred, out)); return out; };
const byText = (root, text) => find(root, (n) => n.tag === "button" && n.textContentValue === text)[0];

{
  const doc = fakeDoc(), calls = [];
  const hud = W.buildHud(doc, { onTap: (p) => calls.push(["tap", p]), onAction: (a, x) => calls.push([a, x]) });
  const allButtons = find(hud.root, (n) => n.tag === "button");
  check("the overlay holds the buttons of the walk", ["Plan", "Nudge", "Fainter", "Stronger", "Restart pins", "Exit AR", "Fine steps", "Coarse steps"].every((l) => byText(hud.root, l)), allButtons.map((b) => b.textContentValue));
  check("the overlay stops its touches from selecting in the AR scene", hud.root.fire("beforexrselect").prevented === true);
  hud.update(W.newWalk(MODEL));
  byText(hud.root, "Exit AR").fire("click"); byText(hud.root, "Stronger").fire("click"); byText(hud.root, "Nudge").fire("click");
  check("the buttons send their actions", JSON.stringify(calls) === JSON.stringify([["exit", undefined], ["opacity", 0.1], ["panel", "nudge"]]), calls);
  const planArea = find(hud.root, (n) => n.listeners.click && n.tag === "div")[0];
  const view = W.planView(MODEL.room_geometry_m, "down");
  const [cx, cy] = W.toPx(view, 2, 1.5);
  planArea.fire("click", { clientX: cx, clientY: cy });
  check("a tap on the plan area gives the plan's metres", calls[3][0] === "tap" && near(calls[3][1], [2, 1.5], 1e-6), calls[3]);
  check("the plan area holds the svg", /<svg/.test(planArea.innerHTML));
  hud.update({ ...W.newWalk(MODEL), panel: "none" });
  check("with the plan off its box is hidden", find(hud.root, (n) => n.style.display === "none").length >= 2);
  check("with two floors there are floor buttons", byText(hud.root, "up") !== undefined && byText(hud.root, "down") !== undefined);
  hud.update(s);
  check("the status says the house is placed", /house is placed/.test(find(hud.root, (n) => n.tag === "div" && /placed/.test(n.textContentValue))[0]?.textContentValue || ""));
}

// ── a whole session, on a fake XR and a fake WebGL ──
// A fake WebGL context that records each call. A constant is its own name, so a test can read `"TRIANGLES"`.
function fakeGl(log, { broken = false } = {}) {
  const calls = [];
  log.calls = calls;
  const own = { calls, makeXRCompatible: async () => { log.compat = true; } };
  return new Proxy(own, {
    get(t, k) {
      if (k in t) return t[k];
      if (typeof k !== "string") return undefined;
      if (/^[A-Z0-9_]+$/.test(k)) return k;
      return (...a) => {
        calls.push([k, ...a]);
        if (k === "getShaderParameter") return !broken;
        if (k === "getProgramParameter") return true;
        if (/InfoLog$/.test(k)) return "the compiler said no";
        if (k.startsWith("create")) return { made: k };
        return 0;
      };
    },
  });
}
class FakeLayer { constructor(session, gl) { this.session = session; this.gl = gl; this.framebuffer = { fb: 1 }; } getViewport() { return { x: 0, y: 0, width: 100, height: 200 }; } }
function fakeSession(log, { spaces = ["local-floor", "local", "viewer"] } = {}) {
  const l = { end: [] };
  const s = {
    enabledFeatures: ["local-floor", "dom-overlay"], visibilityState: "visible", renderState: { baseLayer: null },
    addEventListener: (t, fn) => (l[t] = l[t] || []).push(fn),
    updateRenderState(st) { Object.assign(s.renderState, st); },
    requestReferenceSpace: async (kind) => { if (!spaces.includes(kind)) throw new Error(`no ${kind}`); log.spaceKind = kind; return { kind }; },
    requestAnimationFrame: (fn) => { log.next = fn; log.asked = (log.asked || 0) + 1; return 1; },
    end: async () => { log.ended = true; l.end.forEach((fn) => fn()); },
  };
  return s;
}
const view = () => ({ projectionMatrix: new Float32Array(16).fill(1), transform: { inverse: { matrix: new Float32Array(16).fill(2) } } });
const frameAt = (x, z, depth) => ({
  getViewerPose: () => ({ emulatedPosition: false, views: [view()], transform: { position: { x, y: 1.4, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }),
  getDepthInformation: depth === undefined ? undefined : () => ({ getDepthInMeters: () => depth }),
});
const callsOf = (log, name) => log.calls.filter((c) => c[0] === name);
const settle = async (log) => { for (let i = 0; i < 30 && !log.next; i++) await new Promise((r) => setTimeout(r, 0)); };
const startWith = (log, doc, extra = {}) => {
  const winEvents = {}, timers = {};
  const win = { document: doc, XRWebGLLayer: FakeLayer, setInterval: (fn, ms) => { timers.fn = fn; timers.ms = ms; return 7; }, clearInterval: (id) => { timers.cleared = id; },
    addEventListener: (type, fn) => { winEvents[type] = fn; }, removeEventListener: (type) => { delete winEvents[type]; } };
  const run = W.startArWalk({ win, nav: { xr: { requestSession: async (mode, opts) => { log.mode = mode; log.opts = opts; return (log.session = fakeSession(log, extra.session)); } } },
    model: MODEL, sessionOptions: (root) => ({ domOverlay: { root } }), ...extra.env });
  return { run, win, winEvents, timers };
};

{
  const log = {}, doc = fakeDoc();
  const refused = await W.startArWalk({ win: { document: doc }, nav: { xr: { requestSession: async () => { throw new Error("denied"); } } }, model: MODEL, sessionOptions: () => ({}) });
  check("a refused session says why and leaves no overlay on the page", refused.ok === false && refused.error === "denied" && doc.body.children.length === 0, refused);
  const none = await W.startArWalk({ win: { document: doc }, nav: {}, model: { room_geometry_m: {} }, sessionOptions: () => ({}) });
  check("a model with no room outline is refused before anything starts", none.ok === false && none.error === "no_rooms" && doc.body.children.length === 0, none);

  const docNoGl = fakeDoc({ makeGl: () => null });
  const noGl = await startWith({}, docNoGl).run;
  check("a phone that gives no WebGL context ends the session and removes the overlay", noGl.ok === false && /no webgl/.test(noGl.error) && docNoGl.body.children.length === 0, noGl);

  const logBad = {}, docBad = fakeDoc({ makeGl: () => fakeGl(logBad, { broken: true }) });
  const bad = await startWith(logBad, docBad).run;
  check("a shader that does not compile ends the session with the compiler's words", bad.ok === false && /shader: the compiler said no/.test(bad.error) && logBad.ended === true && docBad.body.children.length === 0, bad);

  const logNoSpace = {}, docNoSpace = fakeDoc({ makeGl: () => fakeGl(logNoSpace) });
  const noSpace = await startWith(logNoSpace, docNoSpace, { session: { spaces: [] } }).run;
  check("a session with no reference space is ended", noSpace.ok === false && /no reference space/.test(noSpace.error) && logNoSpace.ended === true, noSpace);
}

{
  const log2 = {}, doc = fakeDoc({ makeGl: () => fakeGl(log2) });
  const { run, winEvents, timers } = startWith(log2, doc, { env: { depth: true } });
  await settle(log2);
  const root = doc.body.children[0];
  const canvas = doc.canvases[0];
  check("the session is immersive-ar with the overlay's root, and the page stays out of it", log2.mode === "immersive-ar" && log2.opts.domOverlay.root === root, log2.opts);
  check("the context is a webgl one made XR compatible, as in the AR test, and its layer is the session's", canvas.asked.kind === "webgl" && canvas.asked.attrs.xrCompatible === true && log2.compat === true && log2.session.renderState.baseLayer instanceof FakeLayer && log2.session.renderState.baseLayer.gl === canvas.gl, canvas.asked);
  check("the floor space is taken, and the loop starts", log2.spaceKind === "local-floor" && log2.asked === 1);
  log2.next(300, frameAt(0, 0));
  check("the next frame is asked for at the start of each frame", log2.asked === 2);
  const planArea = find(root, (n) => n.listeners.click && n.tag === "div")[0];
  const view1 = W.planView(MODEL.room_geometry_m, "down");
  const tap = (x, y) => { const [cx, cy] = W.toPx(view1, x, y); planArea.fire("click", { clientX: cx, clientY: cy }); };
  check("before the pins the layer is cleared to nothing and nothing is drawn", callsOf(log2, "clearColor").length === 1 && JSON.stringify(callsOf(log2, "clearColor")[0].slice(1)) === "[0,0,0,0]" && callsOf(log2, "drawArrays").length === 0, log2.calls.map((c) => c[0]));
  check("the layer's framebuffer is the target", callsOf(log2, "bindFramebuffer")[0][2] === log2.session.renderState.baseLayer.framebuffer);
  tap(1, 1);
  log2.next(600, frameAt(2, 0));
  tap(3, 1);
  log2.next(900, frameAt(2, 0));
  const draws = callsOf(log2, "drawArrays");
  check("after the second pin the faces are drawn as triangles and the edges as lines", draws.length === 2 && draws[0][1] === "TRIANGLES" && draws[0][3] === 8 * 6 && draws[1][1] === "LINES" && draws[1][3] === 8 * 8, draws);
  check("each view gets its viewport and its two matrices", callsOf(log2, "viewport").at(-1).slice(1).join() === "0,0,100,200" && callsOf(log2, "uniformMatrix4fv").slice(-2).every((c) => c[2] === false && c[3].length === 16), callsOf(log2, "viewport").at(-1));
  check("the faces are drawn at half strength, the edges at 0.9", callsOf(log2, "uniform4f").at(-2)[5] === 0.5 && callsOf(log2, "uniform4f").at(-1)[5] === 0.9, callsOf(log2, "uniform4f").slice(-2));
  check("blending is on and the depth test is off", callsOf(log2, "enable").some((c) => c[1] === "BLEND") && callsOf(log2, "disable").some((c) => c[1] === "DEPTH_TEST") && callsOf(log2, "blendFunc").at(-1).slice(1).join() === "ONE,ONE_MINUS_SRC_ALPHA");
  byText(root, "Stronger").fire("click");
  log2.next(1200, frameAt(2.1, 0, 1.0));
  check("the overlay shows the wall ahead, as measured and as the house says", /Wall ahead: 1.00 m measured, 1.00 m in the house, 0.00 m apart/.test(find(root, (n) => /Wall ahead|Depth:/.test(n.textContentValue))[0]?.textContentValue || ""));
  check("the strength button changes the faces' alpha", Math.abs(callsOf(log2, "uniform4f").at(-2)[5] - 0.6) < 1e-9, callsOf(log2, "uniform4f").slice(-2));
  const uploads = callsOf(log2, "bufferData").length;
  byText(root, "Nudge").fire("click");
  byText(root, "▶").fire("click");
  log2.next(1500, frameAt(2.1, 0));
  check("a nudge uploads the faces again", callsOf(log2, "bufferData").length === uploads + 2, [uploads, callsOf(log2, "bufferData").length]);
  check("a frame that gives no pose still clears the layer and draws nothing", (() => { const n = callsOf(log2, "clearColor").length, d = callsOf(log2, "drawArrays").length; log2.next(1800, { getViewerPose: () => null }); return callsOf(log2, "clearColor").length === n + 1 && callsOf(log2, "drawArrays").length === d; })());
  // A frame that throws does not end the loop, and the overlay says what went wrong.
  const asked = log2.asked;
  log2.next(2100, { getViewerPose: () => { throw new Error("the pose failed"); } });
  check("a frame that throws has already asked for the next one, and shows its fault", log2.asked === asked + 1 && /Fault: the pose failed/.test(find(root, (n) => /Fault:/.test(n.textContentValue))[0]?.textContentValue || ""));
  const drawsBefore = callsOf(log2, "drawArrays").length;
  log2.next(2400, frameAt(2.1, 0));
  check("the loop goes on after the fault, and the faces are drawn again", callsOf(log2, "drawArrays").length === drawsBefore + 2);
  // The log, and the timer that runs apart from the frame loop.
  canvas.fire("webglcontextlost");
  winEvents.error({ message: "boom" });
  winEvents.unhandledrejection({ reason: new Error("nope") });
  timers.fn();
  const logText = find(root, (n) => /session started/.test(n.textContentValue))[0]?.textContentValue || "";
  check("the log names the features, the context, the space, the first frame, the lost context and the errors of the page", /session started, features local-floor,dom-overlay/.test(logText) && /reference space local-floor/.test(logText) && /first frame/.test(logText) && /WEBGL CONTEXT LOST/.test(logText) && /error: boom/.test(logText) && /rejected: nope/.test(logText), logText);
  check("the timer shows the frame count and the time since the last frame", /\d+ frames, last frame \d+ ms ago/.test(logText) && timers.ms === 500, logText);
  byText(root, "Exit AR").fire("click");
  const out = await run;
  check("the exit ends the session and reports the walk", out.ok === true && out.aligned === true && out.frames === 8 && out.depthReads === 1 && out.fault === "the pose failed" && near([out.nudge.dx, out.nudge.dy, out.nudge.deg], [0.1, 0, 0]), out);
  check("the overlay, the timer and the page's listeners are gone, and the program is freed", doc.body.children.length === 0 && timers.cleared === 7 && Object.keys(winEvents).length === 0 && callsOf(log2, "deleteProgram").length === 1, [timers.cleared, Object.keys(winEvents)]);
  const askedAtEnd = log2.asked, drawsAtEnd = callsOf(log2, "drawArrays").length;
  log2.next(3000, frameAt(0, 0));
  check("a frame that arrives after the end asks for no more and draws nothing", log2.asked === askedAtEnd && callsOf(log2, "drawArrays").length === drawsAtEnd);
}

{
  // With depth off the sensor is never read, and its line is hidden.
  const log3 = {}, doc3 = fakeDoc({ makeGl: () => fakeGl(log3) });
  const { run } = startWith(log3, doc3);
  await settle(log3);
  let depthCalls = 0;
  const f = frameAt(0, 0, 2);
  const frame = { ...f, getDepthInformation: () => { depthCalls += 1; return { getDepthInMeters: () => 2 }; } };
  log3.next(300, frame);
  log3.next(900, frame);
  const root3 = doc3.body.children[0];
  check("with depth off the sensor is never read, and its line is hidden", depthCalls === 0 && find(root3, (n) => n.style.display === "none" && /Depth|Wall ahead/.test(n.textContentValue)).length === 1, depthCalls);
  check("the overlay shows the frame rate", find(root3, (n) => /\d+ Hz/.test(n.textContentValue)).length >= 1);
  byText(root3, "Exit AR").fire("click");
  await run;
}

console.log(JSON.stringify({ cases, failures }));
