// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The AR walk page (views/ar_walk.js, T0389 A317): the state of the walk, the plan's view, the faces to draw, the overlay
// that holds every control, and a whole session on a fake XR and a fake three.js.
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
}
const fakeDoc = () => ({ createElement: (tag) => new FakeNode(tag), body: new FakeNode("body") });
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

// ── a whole session, on a fake XR and a fake three.js ──
function fakeThree(log) {
  class Obj { constructor() { this.children = []; } add(o) { this.children.push(o); } remove(o) { this.children = this.children.filter((c) => c !== o); } }
  return {
    DoubleSide: 2,
    Scene: Obj, PerspectiveCamera: class {},
    MeshBasicMaterial: class { constructor(o) { Object.assign(this, o); log.fill = this; } },
    LineBasicMaterial: class { constructor(o) { Object.assign(this, o); } },
    BufferAttribute: class { constructor(a, n) { this.array = a; this.n = n; } },
    BufferGeometry: class { setAttribute(k, a) { this[k] = a; } dispose() { log.disposed = (log.disposed || 0) + 1; } },
    Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } },
    LineSegments: class { constructor(g, m) { this.geometry = g; this.material = m; } },
    WebGLRenderer: class {
      constructor(o) { this.o = o; this.xr = { enabled: false, setReferenceSpaceType: (k) => { log.space = k; }, setSession: async (s) => { log.session = s; }, getReferenceSpace: () => ({}) }; log.renderer = this; }
      setAnimationLoop(fn) { log.loop = fn; }
      render(scene) { log.renders = (log.renders || 0) + 1; log.scene = scene; }
      dispose() { log.rendererDisposed = true; }
    },
  };
}
function fakeSession(log) {
  const l = { end: [] };
  return { enabledFeatures: ["local-floor", "dom-overlay"], addEventListener: (t, fn) => l[t].push(fn), end: async () => { log.ended = true; l.end.forEach((fn) => fn()); } };
}
const frameAt = (x, z, depth) => ({
  getViewerPose: () => ({ emulatedPosition: false, views: [{}], transform: { position: { x, y: 1.4, z }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }),
  getDepthInformation: depth === undefined ? undefined : () => ({ getDepthInMeters: () => depth }),
});

{
  const log = {}, doc = fakeDoc();
  const win = { document: doc };
  const sessionOptions = (root) => { log.root = root; return { domOverlay: { root } }; };
  const refused = await W.startArWalk({ win, nav: { xr: { requestSession: async () => { throw new Error("denied"); } } }, model: MODEL, sessionOptions, loadThree: async () => fakeThree(log) });
  check("a refused session says why and leaves no overlay on the page", refused.ok === false && refused.error === "denied" && doc.body.children.length === 0, refused);
  const none = await W.startArWalk({ win, nav: {}, model: { room_geometry_m: {} }, sessionOptions });
  check("a model with no room outline is refused before anything starts", none.ok === false && none.error === "no_rooms" && doc.body.children.length === 0, none);
  const bad = await W.startArWalk({ win, nav: { xr: { requestSession: async () => fakeSession(log) } }, model: MODEL, sessionOptions, loadThree: async () => { throw new Error("no three"); } });
  check("a three.js that does not load ends the session and removes the overlay", bad.ok === false && bad.error === "no three" && log.ended === true && doc.body.children.length === 0, bad);

  const log2 = {};
  const run = W.startArWalk({ win, depth: true, nav: { xr: { requestSession: async (mode, opts) => { log2.mode = mode; log2.opts = opts; return fakeSession(log2); } } }, model: MODEL, sessionOptions: (root) => ({ domOverlay: { root } }), loadThree: async () => fakeThree(log2) });
  for (let i = 0; i < 20 && !log2.loop; i++) await new Promise((r) => setTimeout(r, 0));
  check("the session is immersive-ar with the overlay's root, and the page stays out of it", log2.mode === "immersive-ar" && log2.opts.domOverlay.root === doc.body.children[0] && log2.space === "local-floor" && log2.renderer.xr.enabled === true, log2.opts);
  const root = doc.body.children[0];
  log2.loop(300, frameAt(0, 0));
  const planArea = find(root, (n) => n.listeners.click && n.tag === "div")[0];
  const view = W.planView(MODEL.room_geometry_m, "down");
  const tap = (x, y) => { const [cx, cy] = W.toPx(view, x, y); planArea.fire("click", { clientX: cx, clientY: cy }); };
  check("before the pins nothing of the house is drawn", log2.scene.children.length === 0);
  tap(1, 1);
  log2.loop(600, frameAt(2, 0));
  tap(3, 1);
  log2.loop(900, frameAt(2, 0));
  check("after the second pin the house is drawn in the scene, at the chosen strength", log2.scene.children.length === 2 && log2.fill.opacity === 0.5, log2.scene.children.length);
  byText(root, "Stronger").fire("click");
  log2.loop(1200, frameAt(2.1, 0, 1.0));
  check("the overlay shows the wall ahead, as measured and as the house says", /Wall ahead: 1.00 m measured, 1.00 m in the house, 0.00 m apart/.test(find(root, (n) => /Wall ahead|Depth:/.test(n.textContentValue))[0]?.textContentValue || ""), find(root, (n) => /Wall ahead|Depth:/.test(n.textContentValue)).map((n) => n.textContentValue));
  check("the strength button changes the house's opacity", Math.abs(log2.fill.opacity - 0.6) < 1e-9, log2.fill.opacity);
  const before = log2.disposed || 0;
  byText(root, "Nudge").fire("click");
  byText(root, "▶").fire("click");
  log2.loop(1500, frameAt(2.1, 0));
  check("a nudge draws the house again and frees the old geometry", log2.scene.children.length === 2 && (log2.disposed || 0) > before, [before, log2.disposed]);
  byText(root, "Exit AR").fire("click");
  const out = await run;
  check("the exit ends the session and reports the walk", out.ok === true && out.aligned === true && out.frames === 5 && out.depthReads === 1 && near([out.nudge.dx, out.nudge.dy, out.nudge.deg], [0.1, 0, 0]), out);
  check("the overlay is gone after the walk", doc.body.children.length === 0 && log2.rendererDisposed === true);

  // A frame that throws does not end the loop, and the overlay says what went wrong.
  const log3 = {}, doc3 = fakeDoc();
  const run3 = W.startArWalk({ win: { document: doc3 }, nav: { xr: { requestSession: async () => fakeSession(log3) } }, model: MODEL, sessionOptions: (root) => ({ domOverlay: { root } }), loadThree: async () => fakeThree(log3) });
  for (let i = 0; i < 20 && !log3.loop; i++) await new Promise((r) => setTimeout(r, 0));
  const root3 = doc3.body.children[0];
  let depthCalls = 0;
  const okFrame = { getViewerPose: () => ({ emulatedPosition: false, views: [{}], transform: { position: { x: 0, y: 1.4, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } }), getDepthInformation: () => { depthCalls += 1; return { getDepthInMeters: () => 2 }; } };
  log3.loop(300, okFrame);
  log3.loop(600, { getViewerPose: () => { throw new Error("the pose failed"); } });
  check("a frame that throws shows its fault in the overlay", /Fault: the pose failed/.test(find(root3, (n) => /Fault:/.test(n.textContentValue))[0]?.textContentValue || ""), find(root3, (n) => /Fault/.test(n.textContentValue)).map((n) => n.textContentValue));
  log3.loop(900, okFrame);
  log3.loop(1200, okFrame);
  check("the loop goes on after the fault, and the renderer is called in the frames that work", log3.renders >= 3, log3.renders);
  check("with depth off the sensor is never read, and its line is hidden", depthCalls === 0 && find(root3, (n) => n.style.display === "none" && /Depth|Wall ahead/.test(n.textContentValue)).length === 1, depthCalls);
  check("the overlay shows the frame rate", find(root3, (n) => /\d+ Hz/.test(n.textContentValue)).length >= 1);
  byText(root3, "Exit AR").fire("click");
  const out3 = await run3;
  check("the walk reports its last fault", out3.ok === true && out3.fault === "the pose failed", out3);
}

console.log(JSON.stringify({ cases, failures }));
