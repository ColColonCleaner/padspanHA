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
const G = await import(pathToFileURL(join(WWW, "views", "ar_walk_geometry.js")).href);
const FITM = await import(pathToFileURL(join(WWW, "views", "ar_walk_fit.js")).href);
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
check("the walk starts before the scan, on the floor at elevation 0, with no tracking, no room chosen, no panel and the house at 85%", w.phase === "place" && w.floorId === "down" && w.tracking === "none" && w.opacity === 0.85 && w.locked === null && w.room === "" && w.panel === "none" && w.marker === undefined, w);
const est = W.newWalk(MODEL, true, { x_m: 1, y_m: 1.5, floor_id: "up" });
check("PadSpan's estimate of the phone is kept as an estimate, and starts the walk on its floor", est.floorId === "up" && near([est.estimate.x, est.estimate.y], [1, 1.5]) && est.estimate.floorId === "up", est.estimate);
check("an estimate on a floor that has no outline, or with no numbers, is not used", W.newWalk(MODEL, true, { x_m: 1, y_m: 1, floor_id: "cellar" }).estimate === null && W.newWalk(MODEL, true, { x_m: NaN, y_m: 1, floor_id: "up" }).floorId === "down");
check("a floor can be picked, and an unknown one is refused", W.setFloor(w, "up").floorId === "up" && W.setFloor(w, "none").floorId === "down");
check("the rooms to choose from are listed by floor, lowest first, and a room with no outline is left out", JSON.stringify(W.roomChoices(w)) === JSON.stringify([{ floorId: "down", rooms: ["Hall", "Kitchen"] }, { floorId: "up", rooms: ["Loft"] }]), W.roomChoices(w));
const inLoft = W.setRoom(w, "Loft");
check("choosing a room takes the walk to its floor, and no room clears the choice", inLoft.room === "Loft" && inLoft.floorId === "up" && W.setRoom(inLoft, "").room === "" && W.setRoom(inLoft, "").floorId === "up", inLoft.room);
check("a name that is no room, or a room with no outline, is refused", W.setRoom(w, "Nowhere") === w && W.setRoom(w, "Dot") === w);
check("the opacity steps and stays between 0.1 and 0.9", near([W.setOpacity(w, 0.1).opacity], [0.9]) && near([W.setOpacity(w, -0.1).opacity], [0.75]) && W.setOpacity(w, -1).opacity === 0.1 && W.setOpacity(w, 1).opacity === 0.9);
check("a panel button toggles its panel", W.setPanel(w, "plan").panel === "plan" && W.setPanel(W.setPanel(w, "plan"), "plan").panel === "none" && W.setPanel(w, "nudge").panel === "nudge");

// ── the pose ──
check("a pose of the session is tracking, and an estimated one is not", W.onPose(w, pose(0, 1.4, 0)).tracking === "ok" && W.onPose(w, pose(0, 1.4, 0, { emulated: true })).tracking === "emulated");
check("no pose at the start is none, and after a pose it is lost", W.onPose(w, null).tracking === "none" && W.onPose(W.onPose(w, pose(0, 1.4, 0)), null).tracking === "lost");
const q90 = { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 };
check("the camera looks down -z with no turn, and a quarter turn looks to -x", near(W.forwardOf({ x: 0, y: 0, z: 0, w: 1 }), [0, -1]) && near(W.forwardOf(q90), [-1, 0], 1e-9));
check("the 3D direction: -z, -x, and up for a tilt of 90 degrees", near(W.forward3({ x: 0, y: 0, z: 0, w: 1 }), [0, 0, -1]) && near(W.forward3(q90), [-1, 0, 0], 1e-9) && near(W.forward3({ x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 }), [0, 1, 0], 1e-9));
check("the walk counts the tracked frames and the frames that gave a depth", (() => { const a = W.onPose(W.onPose(w, { ...pose(0, 1.4, 0), depth: 2 }), { ...pose(0, 1.4, 0), depth: 2 }); return a.trackedFrames === 2 && a.depthReads === 2 && W.onPose(w, pose(0, 1.4, 0, { emulated: true })).trackedFrames === 0; })());
check("a depth that is not a distance is dropped", W.onPose(w, { ...pose(0, 1.4, 0), depth: NaN }).pose.depth === null && W.onPose(w, { ...pose(0, 1.4, 0), depth: 0 }).pose.depth === null && W.onPose(w, { ...pose(0, 1.4, 0), depth: 2.5 }).pose.depth === 2.5);

// ── before the scan ──
check("until the camera tracks, the page asks for that", W.stageOf(w) === "wait_tracking" && W.stageOf(W.onPose(W.onPose(w, pose(0, 1.4, 0)), null)) === "lost");
const p = W.onPose(w, pose(0, 1.4, 0));
check("with tracking the page waits for the scan, and no house is placed before it", W.stageOf(p) === "place" && W.alignmentOf(p) === null && W.here(p) === null && W.headingOnPlan(p) === null);
check("a nudge before the scan changes nothing", W.nudgeBy(p, "right") === p);

// ── after the scan ──
// The scan's alignment, as scanApply makes it: the camera at the plan's (5, 2), looking up the page.
const L = { ...p, phase: "aligned", locked: G.alignFromPose([0, 0], [0, -1], [5, 2], 270, 0, 0), showHouse: true, panel: "plan" };
check("the kept alignment puts the camera where the scan placed it, and the stage is aligned", W.stageOf(L) === "aligned" && near(W.here(L), [5, 2, 1.4]), W.here(L));
check("and the camera looks up the page: 270 degrees on the plan", near(W.headingOnPlan(L), [0, -1], 1e-9), W.headingOnPlan(L));
const moved = W.onPose(L, pose(1, 1.4, 0));
check("after the scan, a move of the phone is a move in the house", near(W.here(moved), [6, 2, 1.4]), W.here(moved));
const nL = W.nudgeBy(W.nudgeBy(L, "right"), "cw");
check("the nudge moves the kept alignment", near([nL.dx, nL.dy, nL.deg], [0.1, 0, 2]) && near(W.here(nL).slice(0, 2), [5.1, 2], 1e-9), [nL.dx, nL.dy, nL.deg]);
check("coarse steps are larger", near([W.nudgeBy(W.setStep(L, "coarse"), "right").dx], [0.5]) && W.nudgeBy(W.setStep(L, "coarse"), "cw").deg === 15);
check("a floor's elevation is the house's height", near(W.here(W.onPose({ ...L, locked: G.alignFromPose([0, 0], [0, -1], [5, 2], 270, 2.9, 0) }, pose(0, 1.4, 0))), [5, 2, 4.3]));
const back = W.placeAgain(W.onPose(L, pose(1, 1.4, 0)));
check("placing again goes back to the start of the walk: no alignment, and no house placed", back.phase === "place" && back.locked === null && W.alignmentOf(back) === null && W.stageOf(back) === "place", back.phase);

// ── the band of heights that is drawn ──
check("the band is the camera's floor, and does not move with the camera's height", JSON.stringify(W.bandOf(w, 1.2)) === JSON.stringify(W.bandOf(w, 1.7)) && W.bandOf(w, 1.2).zmin === -0.4 && W.bandOf(w, 1.2).zmax === 2.45);
check("on the upper floor the band is that floor's", JSON.stringify(W.bandOf(w, 4.3)) === JSON.stringify({ zmin: 2.9 - 0.4, zmax: 2.9 + 2.45 }) && W.bandOf(w, 3.3).zmin === 2.5);
check("a low camera under the upper floor's base stays on the lower floor", W.bandOf(w, 2.8).zmin === -0.4);
check("with no floor bases the band follows the height", JSON.stringify(W.bandOf({ floors: [{ id: "x", base: null }] }, 1.4)) === JSON.stringify({ zmin: 1.4 - W.VIEW_BELOW_M, zmax: 1.4 + W.VIEW_ABOVE_M }));

// ── the depth ──
const on ={ ...p, depthOn: true };
check("the depth sensor is read only when asked for, and after the camera has tracked for a while", W.depthDue(p) === false && W.depthDue({ ...on, trackedFrames: 9 }) === false && W.depthDue({ ...on, trackedFrames: 10 }) === true && W.depthDue({ ...p, trackedFrames: 500 }) === false);
const wall = new Float32Array([0, 0, 0, 6, 0, 0, 6, 0, 3, 0, 0, 0, 6, 0, 3, 0, 0, 3]);       // a wall along y = 0, 6 m long and 3 m high
check("a ray to a triangle gives its distance, and the nearest of two", Math.abs(W.rayHitTriangles([3, 2, 1], [0, -1, 0], wall) - 2) < 1e-9 && Math.abs(W.rayHitTriangles([3, 2, 1], [0, -1, 0], new Float32Array([...wall, 0, -1, 0, 6, -1, 0, 6, -1, 3])) - 2) < 1e-9);
check("a ray past the edge, away from it, parallel to it, or in a band that leaves the triangle out gives none", W.rayHitTriangles([8, 2, 1], [0, -1, 0], wall) === null && W.rayHitTriangles([3, 2, 1], [0, 1, 0], wall) === null && W.rayHitTriangles([3, 2, 1], [1, 0, 0], wall) === null && W.rayHitTriangles([3, 2, 1], [0, -1, 0], wall, 5, 9) === null);
const ahead = W.aheadCheck({ ...W.onPose({ ...p, phase: "aligned", locked: G.alignFromPose([0, 0], [0, -1], [3, 1], 270, 0, 0), house: { pos: wall } }, { ...pose(0, 1.4, 0), depth: 1.05 }) });
check("the wall ahead is 1 m in the house, and the sensor's 1.05 m is 0.05 m apart", ahead.measured === 1.05 && Math.abs(ahead.model - 1) < 1e-9 && Math.abs(ahead.diff - 0.05) < 1e-9, ahead);
check("with no depth reading there is a model distance and no difference, and with no house only the sensor", (() => { const a = W.aheadCheck(W.onPose({ ...p, phase: "aligned", locked: G.alignFromPose([0, 0], [0, -1], [3, 1], 270, 0, 0), house: { pos: wall } }, pose(0, 1.4, 0))); const b = W.aheadCheck(W.onPose(p, { ...pose(0, 1.4, 0), depth: 3 })); return a.measured === null && Math.abs(a.model - 1) < 1e-9 && a.diff === null && b.measured === 3 && b.model === null; })());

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
const px = W.toPx(v, 3.5, 1.5);
check("a point goes into the box", px[0] > 0 && px[0] < 320 && px[1] > 0 && px[1] < 220, px);
check("a floor with no outline has no plan", W.planView(MODEL.room_geometry_m, "cellar") === null && W.planSvg({ ...w, floorId: "cellar" }) === "");
const svg = W.planSvg(L);
check("after the scan the plan's svg holds the rooms and the camera with its arrow, in blue", /Hall/.test(svg) && /Kitchen/.test(svg) && /rgb\(96,165,250\)/.test(svg) && /<line/.test(svg) && !/Loft/.test(svg), svg.slice(0, 200));
check("before the scan the plan draws no camera, and nothing is amber", !/<circle/.test(W.planSvg(p)) && !/rgb\(245,158,11\)/.test(W.planSvg(p)));
check("a room's name is escaped in the svg", /&lt;b&gt;/.test(W.planSvg({ ...w, rooms: { "<b>": rect("down", [[0, 0], [1, 0], [1, 1]]) }, floorId: "down" })));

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
  const hud = W.buildHud(doc, { onAction: (a, x) => calls.push([a, x]) });
  const allButtons = find(hud.root, (n) => n.tag === "button");
  check("the overlay holds the buttons of the walk, and no Lock", ["Plan", "Adjust", "Fainter", "Stronger", "Place again", "Find my place", "Exit AR", "Fine steps", "Coarse steps"].every((l) => byText(hud.root, l)) && byText(hud.root, "Lock") === undefined, allButtons.map((b) => b.textContentValue));
  check("the overlay stops its touches from selecting in the AR scene", hud.root.fire("beforexrselect").prevented === true);
  hud.update(W.newWalk(MODEL));
  byText(hud.root, "Exit AR").fire("click"); byText(hud.root, "Stronger").fire("click"); byText(hud.root, "Adjust").fire("click");
  check("the buttons send their actions", JSON.stringify(calls) === JSON.stringify([["exit", undefined], ["opacity", 0.1], ["panel", "nudge"]]), calls);
  const sel = find(hud.root, (n) => n.tag === "select")[0], options = sel ? find(sel, (n) => n.tag === "option") : [];
  check("the overlay holds a room list: any room first, then each floor's rooms", !!sel && options.map((o) => o.value).join("|") === "|Hall|Kitchen|Loft" && options[0].textContentValue === "Any room: search the whole house" && find(sel, (n) => n.tag === "optgroup").map((g) => g.label).join() === "down,up", options.map((o) => o.value));
  sel.value = "Kitchen"; sel.fire("change");
  check("a choice in the list sends the room", JSON.stringify(calls.at(-1)) === JSON.stringify(["room", "Kitchen"]), calls.at(-1));
  hud.update(W.setRoom(W.newWalk(MODEL), "Loft"));
  check("the list shows the chosen room", sel.value === "Loft" && sel.style.display === "", sel.value);
  hud.update({ ...W.newWalk(MODEL), depthOn: true, scan: { state: "scanning", n: 3, cover: 0.1, verdict: "" } });
  check("the list is hidden while the scan runs", sel.style.display === "none");
  // The square that the look's grid covers: hidden until the session gives its place, shown while a scan runs, and hidden after.
  const aimEl = find(hud.root, (n) => n.tag === "div" && /position:absolute/.test(n.style.cssText))[0];
  check("the aim square is hidden while the session has not given its place", !!aimEl && aimEl.style.display === "none");
  const projA = new Float32Array(16); projA[0] = 1 / Math.tan(0.5) / (9 / 16); projA[5] = 1 / Math.tan(0.5); projA[10] = -1.001; projA[11] = -1;
  hud.setAim(W.aimBox(projA));
  hud.update({ ...W.newWalk(MODEL), depthOn: true, scan: { state: "scanning", n: 3, cover: 0.1, verdict: "" } });
  check("while a scan runs the aim square shows round the middle of the view, 10 degrees each way", aimEl.style.display === "" && near([parseFloat(aimEl.style.left) + parseFloat(aimEl.style.width) / 2, parseFloat(aimEl.style.top) + parseFloat(aimEl.style.height) / 2], [50, 50], 0.02) && near([parseFloat(aimEl.style.height)], [100 * Math.tan((5 * Math.PI) / 180) * projA[5]], 0.02) && /pointer-events:none/.test(aimEl.style.cssText), [aimEl.style.left, aimEl.style.top, aimEl.style.width, aimEl.style.height]);
  check("the aim square follows an off-centre projection", (() => { const Q = Float32Array.from(projA); Q[8] = 0.1; Q[9] = -0.06; const b = W.aimBox(Q), g = FITM.lookGrid(Q); return near([b.left, b.left + b.width, b.top, b.top + b.height], [g[0].u, g.at(-1).u, g[0].v, g.at(-1).v], 1e-9); })());
  hud.update({ ...W.newWalk(MODEL), depthOn: true, scan: { state: "done", n: 3, cover: 0.1, verdict: "sure" } });
  check("after the scan the aim square is hidden again", aimEl.style.display === "none");
  hud.update({ ...W.newWalk(MODEL), panel: "plan" });
  const planArea = find(hud.root, (n) => /<svg/.test(n.innerHTML))[0];
  check("the plan area holds the svg, and a tap on it does nothing", !!planArea && !planArea.listeners.click, planArea && planArea.listeners);
  hud.update({ ...W.newWalk(MODEL), panel: "none" });
  check("with the plan off its box is hidden", find(hud.root, (n) => n.style.display === "none").length >= 2);
  check("with two floors there are floor buttons", byText(hud.root, "up") !== undefined && byText(hud.root, "down") !== undefined);
  hud.update(L);
  check("after the scan the status says the house is locked, and Place again shows", /house is locked/.test(find(hud.root, (n) => n.tag === "div" && /locked/.test(n.textContentValue))[0]?.textContentValue || "") && byText(hud.root, "Place again").style.display === "");
  hud.update(p);
  check("before the scan the status says to choose the room and press Find my place, and Place again is hidden", find(hud.root, (n) => /Choose the room that you stand in/.test(n.textContentValue)).length === 1 && byText(hud.root, "Place again").style.display === "none");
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
        if (k === "getUniformLocation" || k === "getAttribLocation") return a[1];          // a location is its own name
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
const HOUSE = { triangles: 2, pos: new Float32Array([0, 0, 0, 6, 0, 0, 6, 0, 3, 0, 0, 0, 6, 0, 3, 0, 0, 3]), col: new Float32Array(18).fill(0.5), box: null };
const startWith = (log, doc, extra = {}) => {
  const winEvents = {}, timers = {};
  const win = { document: doc, XRWebGLLayer: FakeLayer, setInterval: (fn, ms) => { timers.fn = fn; timers.ms = ms; return 7; }, clearInterval: (id) => { timers.cleared = id; },
    addEventListener: (type, fn) => { winEvents[type] = fn; }, removeEventListener: (type) => { delete winEvents[type]; }, ...(extra.win || {}) };
  const run = W.startArWalk({ win, nav: { xr: { requestSession: async (mode, opts) => { log.mode = mode; log.opts = opts; return (log.session = fakeSession(log, extra.session)); } } },
    model: MODEL, house: HOUSE, sessionOptions: (root) => ({ domOverlay: { root } }), ...extra.env });
  return { run, win, winEvents, timers };
};
const uniform = (log, name) => log.calls.filter((c) => c[0] === "uniform1f" && c[1] === name);
const lastModel = (log) => Array.from(callsOf(log, "uniformMatrix4fv").filter((c) => c[1] === "uModel").at(-1)[3]);
const texts = (root, re) => find(root, (n) => re.test(n.textContentValue)).map((n) => n.textContentValue);

const SW = await (async () => {
  const F = await import(pathToFileURL(join(WWW, "views", "ar_walk_fit.js")).href);
  const tris = [];
  const quad = (a, b, c, d) => tris.push(...a, ...b, ...c, ...a, ...c, ...d);
  const wall = (x1, y1, x2, y2, z0 = 0, z1 = 2.5) => quad([x1, y1, z0], [x2, y2, z0], [x2, y2, z1], [x1, y1, z1]);
  wall(0, 0, 6, 0); wall(6, 0, 6, 4); wall(6, 4, 0, 4); wall(0, 4, 0, 0); wall(2, 0, 2, 1.3); wall(4.5, 4, 4.5, 2.6);
  quad([0, 0, 0], [6, 0, 0], [6, 4, 0], [0, 4, 0]); quad([0, 0, 2.5], [6, 0, 2.5], [6, 4, 2.5], [0, 4, 2.5]);
  const pos = Float32Array.from(tris);
  const scanHouse = { triangles: pos.length / 9, pos, col: new Float32Array(pos.length).fill(0.5), box: null };
  const proj = new Float32Array(16); proj[0] = 1 / Math.tan(0.5) / (9 / 16); proj[5] = 1 / Math.tan(0.5); proj[10] = -1.001; proj[11] = -1;
  const qmul = (a, b) => ({ w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w });
  const yawQ = (yaw, pitch = -0.1) => qmul({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, { x: Math.sin(pitch / 2), y: 0, z: 0, w: Math.cos(pitch / 2) });
  const truth = { x: 3.1, y: 1.4, turn: 0.7 };
  // The camera is at the AR frame's origin, 1.4 m up, and the AR frame is the house's turned by 0.7 and moved to (3.1, 1.4).
  const turning = (yaw, pitch) => {
    const q = yawQ(yaw, pitch), view = { projectionMatrix: proj, transform: { orientation: q, inverse: { matrix: new Float32Array(16) } } };
    return {
      getViewerPose: () => ({ emulatedPosition: false, views: [view], transform: { position: { x: 0, y: 1.4, z: 0 }, orientation: q } }),
      getDepthInformation: () => ({ width: 160, height: 90, getDepthInMeters: (u, v) => {
        const [sm] = F.samplesFrom({ projectionMatrix: proj, orientation: q }, [{ u, v, depth: 1 }]);
        const c = Math.cos(truth.turn), s = Math.sin(truth.turn);
        const t = W.rayHitTriangles([truth.x, truth.y, 1.4], [c * sm.dir[0] - s * sm.dir[2], s * sm.dir[0] + c * sm.dir[2], sm.dir[1]], pos);
        return t === null ? 0 : t * sm.scale;
      } }),
    };
  };
  return { F, scanHouse, pos, proj, yawQ, truth, turning };
})();
const waitFit = async (root) => { for (let i = 0; i < 600; i++) { if (texts(root, /placed and locked|found no place/).length) return; await new Promise((r) => setTimeout(r, 25)); } };
// The walk's scan on a session: the camera tracks for a while, the person presses Find my place, turns on the spot and presses Done, and
// the fit places the house.
const scanThrough = async (log, root, t0 = 1000) => {
  for (let i = 0; i < 100; i++) log.next(t0 + 300 * i, SW.turning(0));
  byText(root, "Find my place").fire("click");
  const t1 = t0 + 300 * 100 + 1000;
  for (let i = 0; i < 280; i++) log.next(t1 + i * 90, SW.turning(i * 0.04));
  byText(root, "Done").fire("click");
  await waitFit(root);
};

{
  const doc = fakeDoc();
  const refused = await W.startArWalk({ win: { document: doc }, nav: { xr: { requestSession: async () => { throw new Error("denied"); } } }, model: MODEL, house: HOUSE, sessionOptions: () => ({}) });
  check("a refused session says why and leaves no overlay on the page", refused.ok === false && refused.error === "denied" && doc.body.children.length === 0, refused);
  const none = await W.startArWalk({ win: { document: doc }, nav: {}, model: { room_geometry_m: {} }, house: HOUSE, sessionOptions: () => ({}) });
  check("a model with no room outline is refused before anything starts", none.ok === false && none.error === "no_rooms" && doc.body.children.length === 0, none);
  const noHouse = await W.startArWalk({ win: { document: doc }, nav: {}, model: MODEL, house: null, sessionOptions: () => ({}) });
  check("a walk with no 3D house is refused before anything starts", noHouse.ok === false && noHouse.error === "no_house" && doc.body.children.length === 0, noHouse);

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
  const { run, winEvents, timers } = startWith(log2, doc, { env: { depth: true, house: SW.scanHouse, estimate: { x_m: 3, y_m: 1.5, floor_id: "down" } } });
  await settle(log2);
  const root = doc.body.children[0], canvas = doc.canvases[0];
  byText(root, "Details").fire("click");                                         // the log, the rate and the wall ahead show only when asked for
  check("the session is immersive-ar with the overlay's root, and the page stays out of it", log2.mode === "immersive-ar" && log2.opts.domOverlay.root === root, log2.opts);
  check("the context is a webgl one made XR compatible, as in the AR test, and its layer is the session's", canvas.asked.kind === "webgl" && canvas.asked.attrs.xrCompatible === true && log2.compat === true && log2.session.renderState.baseLayer instanceof FakeLayer && log2.session.renderState.baseLayer.gl === canvas.gl, canvas.asked);
  check("the house's triangles are uploaded once, as positions and colours", callsOf(log2, "bufferData").length === 2 && callsOf(log2, "bufferData")[0][2] === SW.scanHouse.pos && callsOf(log2, "bufferData")[1][2] === SW.scanHouse.col);
  check("the floor space is taken, and the loop starts", log2.spaceKind === "local-floor" && log2.asked === 1);
  check("before the camera tracks the layer is cleared to nothing and no house is drawn", (() => { log2.next(300, { getViewerPose: () => null }); return callsOf(log2, "clearColor").length === 1 && JSON.stringify(callsOf(log2, "clearColor")[0].slice(1)) === "[0,0,0,0]" && callsOf(log2, "drawArrays").length === 0; })());
  check("the layer's framebuffer is the target", callsOf(log2, "bindFramebuffer")[0][2] === log2.session.renderState.baseLayer.framebuffer);
  log2.next(600, frameAt(0, 0));
  check("the house is not drawn before the scan has placed it, and the button offers to show it", callsOf(log2, "drawArrays").length === 0 && byText(root, "Show house") !== undefined);
  byText(root, "Show house").fire("click");
  log2.next(650, frameAt(0, 0));
  check("with the house shown but no place found, nothing is drawn", callsOf(log2, "drawArrays").length === 0);
  check("before the scan the page says to choose a room and press Find my place", texts(root, /Choose the room that you stand in/).length === 1);
  await scanThrough(log2, root);
  const shaderCalls = [...callsOf(log2, "shaderSource")];
  log2.calls.length = 0;
  log2.next(100000, frameAt(0, 0));
  const draws = callsOf(log2, "drawArrays");
  check("with the house placed by the scan, it is drawn in two passes, depth first and then colour, and the button says Hide house", draws.length === 2 && draws.every((d) => d[1] === "TRIANGLES" && d[3] === 3 * SW.scanHouse.triangles) && byText(root, "Hide house") !== undefined, draws);
  const masks = callsOf(log2, "colorMask").map((c) => c.slice(1).join());
  check("the first pass writes no colour, the second writes colour and no depth, and the depth mask is back after", masks.join("|") === "false,false,false,false|true,true,true,true" && callsOf(log2, "depthFunc").map((c) => c[1]).join() === "LESS,LEQUAL" && callsOf(log2, "depthMask").map((c) => c[1]).join() === "true,false,true", [masks, callsOf(log2, "depthMask")]);
  check("the second pass blends, premultiplied, over the camera", callsOf(log2, "blendFunc").at(-1).slice(1).join() === "ONE,ONE_MINUS_SRC_ALPHA" && callsOf(log2, "enable").some((c) => c[1] === "DEPTH_TEST"));
  check("each view gets its viewport and its two matrices", callsOf(log2, "viewport").at(-1).slice(1).join() === "0,0,100,200" && callsOf(log2, "uniformMatrix4fv").filter((c) => c[1] === "uProj" || c[1] === "uView").every((c) => c[3].length === 16));
  check("the alpha is the walk's 85%, and the band is the camera's floor: 0.4 m under its base to 2.45 m over it", Math.abs(uniform(log2, "uAlpha").at(-1)[2] - 0.85) < 1e-9 && Math.abs(uniform(log2, "uZmin").at(-1)[2] - -0.4) < 1e-6 && Math.abs(uniform(log2, "uZmax").at(-1)[2] - 2.45) < 1e-6, [uniform(log2, "uZmin").at(-1), uniform(log2, "uZmax").at(-1)]);
  const m0 = lastModel(log2);
  check("the session's depth range is narrow, for the layer's depth precision", log2.session.renderState.depthNear === W.DEPTH_NEAR_M && log2.session.renderState.depthFar === W.DEPTH_FAR_M && W.DEPTH_FAR_M <= 50);
  check("the depth pass is pushed back by a polygon offset, which is off again for the colour pass", callsOf(log2, "polygonOffset").length >= 1 && callsOf(log2, "enable").some((c) => c[1] === "POLYGON_OFFSET_FILL") && callsOf(log2, "disable").some((c) => c[1] === "POLYGON_OFFSET_FILL"));
  const mPlaced = m0;
  check("the house's matrix is the scan's alignment: 16 finite numbers", m0.length === 16 && m0.every(Number.isFinite), m0);
  log2.next(100900, frameAt(2, 0));
  check("after the scan, a move of the phone does not move the house", near(lastModel(log2), m0, 1e-6));
  check("the label says Place again, and the status says that the house is locked", byText(root, "Place again").style.display === "" && texts(root, /The house is locked/).length === 1);
  log2.next(101800, frameAt(3.5, -1));
  check("and a longer move does not move it either", near(lastModel(log2), mPlaced, 1e-6));
  byText(root, "Adjust").fire("click");
  byText(root, "▶").fire("click");
  log2.next(102100, frameAt(3.5, -1));
  check("after the lock, a nudge moves the house, and says how far", !near(lastModel(log2), mPlaced, 1e-6) && texts(root, /Shift 0.1 m, 0.0 m, turn 0°/).length === 1);
  byText(root, "Stronger").fire("click");
  log2.next(102400, frameAt(3.5, -1));
  check("the house is drawn in the model's own colours, with no tint", shaderCalls.length >= 2 && shaderCalls.every((c) => !/teal|mix\(/.test(String(c[2]))), shaderCalls.map((c) => String(c[2]).slice(0, 60)));
  check("the strength button changes the house's alpha", Math.abs(uniform(log2, "uAlpha").at(-1)[2] - 0.9) < 1e-9, uniform(log2, "uAlpha").at(-1));
  byText(root, "Place again").fire("click");
  log2.next(102700, frameAt(3.5, -1));
  check("Place again goes back to the start of the walk: the scan button and the room list are back, and the house is hidden", byText(root, "Find my place") !== undefined && texts(root, /Choose the room that you stand in/).length === 1 && byText(root, "Place again").style.display === "none");
  // A frame that gives no pose still clears the layer and draws nothing.
  const clears = callsOf(log2, "clearColor").length, drawn = callsOf(log2, "drawArrays").length;
  log2.next(103000, { getViewerPose: () => null });
  check("a frame that gives no pose still clears the layer and draws nothing", callsOf(log2, "clearColor").length === clears + 1 && callsOf(log2, "drawArrays").length === drawn);
  // A frame that throws does not end the loop, and the overlay says what went wrong.
  const asked = log2.asked;
  log2.next(103300, { getViewerPose: () => { throw new Error("the pose failed"); } });
  check("a frame that throws has already asked for the next one, and shows its fault", log2.asked === asked + 1 && texts(root, /Fault: the pose failed/).length >= 1);
  const clearsBefore = callsOf(log2, "clearColor").length;
  log2.next(103600, frameAt(3.5, -1));
  check("the loop goes on after the fault", callsOf(log2, "clearColor").length === clearsBefore + 1);
  // The log, and the timer that runs apart from the frame loop.
  canvas.fire("webglcontextlost");
  winEvents.error({ message: "boom" });
  winEvents.unhandledrejection({ reason: new Error("nope") });
  timers.fn();
  const logText = texts(root, /session started/)[0] || "";
  check("the log names the features, the space, the house, the first frame, a lost context and the page's errors", /session started, features local-floor,dom-overlay/.test(logText) && /reference space local-floor/.test(logText) && new RegExp(`house ${SW.scanHouse.triangles} triangles`).test(logText) && /first frame/.test(logText) && /WEBGL CONTEXT LOST/.test(logText) && /error: boom/.test(logText) && /rejected: nope/.test(logText), logText);
  check("the timer shows the frame count and the time since the last frame", /\d+ frames, last frame \d+ ms ago/.test(logText) && timers.ms === 500, logText);
  byText(root, "Exit AR").fire("click");
  const out = await run;
  check("the exit ends the session and reports the walk", out.ok === true && out.aligned === false && out.fault === "the pose failed" && out.frames > 300 && near([out.nudge.dx, out.nudge.dy, out.nudge.deg], [0, 0, 0]), out);
  check("the overlay, the timer and the page's listeners are gone, and the program is freed", doc.body.children.length === 0 && timers.cleared === 7 && Object.keys(winEvents).length === 0 && callsOf(log2, "deleteProgram").length === 2, [timers.cleared, Object.keys(winEvents)]);
  const askedAtEnd = log2.asked, drawsAtEnd = callsOf(log2, "drawArrays").length;
  log2.next(104000, frameAt(0, 0));
  check("a frame that arrives after the end asks for no more and draws nothing", log2.asked === askedAtEnd && callsOf(log2, "drawArrays").length === drawsAtEnd);
}

{
  // The depth sensor: not asked for in the plain walk, and in the depth walk not read until the camera has tracked for a while.
  const log3 = {}, doc3 = fakeDoc({ makeGl: () => fakeGl(log3) });
  const { run } = startWith(log3, doc3);
  await settle(log3);
  let plainCalls = 0;
  const plain = { ...frameAt(0, 0), getDepthInformation: () => { plainCalls += 1; return { getDepthInMeters: () => 2 }; } };
  for (let i = 0; i < 120; i++) log3.next(300 * (i + 1), plain);
  const root3 = doc3.body.children[0];
  byText(root3, "Details").fire("click");
  check("with depth off the sensor is never read, and its line is hidden", plainCalls === 0 && texts(root3, /Depth|Wall ahead/).length === 0 && find(root3, (n) => n.style.display === "none").length >= 1, plainCalls);
  check("the overlay shows the frame rate", find(root3, (n) => /\d+ Hz/.test(n.textContentValue)).length >= 1);
  byText(root3, "Exit AR").fire("click");
  await run;

  const log4 = {}, doc4 = fakeDoc({ makeGl: () => fakeGl(log4) });
  const { run: run4 } = startWith(log4, doc4, { env: { depth: true } });
  await settle(log4);
  let reads = 0;
  const sensed = (d) => ({ ...frameAt(3.5, 1.5), getDepthInformation: () => { reads += 1; return { width: 160, height: 90, getDepthInMeters: () => d }; } });
  for (let i = 0; i < W.DEPTH_AFTER_FRAMES - 1; i++) log4.next(300 * (i + 1), sensed(1.5));
  const root4 = doc4.body.children[0];
  byText(root4, "Details").fire("click");
  check("the depth sensor is not read in the first 9 frames, and the line says it waits", reads === 0 && texts(root4, /Depth: waiting for the camera to settle/).length === 1, reads);
  log4.next(300 * 10, sensed(1.5));
  log4.next(300 * 10 + 50, sensed(1.5));
  check("the first read comes at the 10th tracked frame, at most ten times a second", reads === 1, reads);
  for (let i = 0; i < 4; i++) log4.next(300 * (11 + i), sensed(1.5));
  const logLine = texts(root4, /depth read/)[0] || "";
  check("the first reads are timed and logged with what they returned", /depth read \d+ ms: 160x90, 1\.50 m/.test(logLine), logLine);
  check("the wall ahead is shown as measured, and the house says nothing before the scan has placed it", texts(root4, /Wall ahead: 1\.50 m measured/).length >= 1, texts(root4, /Wall ahead|Depth:/));
  const throwing = { ...frameAt(3.5, 1.5), getDepthInformation: () => { throw new Error("no depth now"); } };
  log4.next(300 * 100, throwing);
  log4.next(300 * 101, throwing);
  check("a depth read that throws is logged and does not stop the frame", /depth read \d+ ms threw: no depth now/.test(texts(root4, /threw/)[0] || "") && callsOf(log4, "clearColor").length > 15);
  byText(root4, "Exit AR").fire("click");
  const out4 = await run4;
  check("the walk reports how many frames gave a depth", out4.ok === true && out4.depthReads >= 1, out4);
}

{
  // The recording: Record after the lock, poses to the server, Stop with the alignment as pins, Save, and what a leaving walk closes.
  const calls = [], clock = { t: 100 };
  const callWS = async (m) => {
    calls.push(m);
    switch (m.type) {
      case "padspan_ha/walk_start": return { walk_id: "ar_9", server_time: 5000 };
      case "padspan_ha/walk_ping": return { server_time: 5000 };
      case "padspan_ha/walk_clock": return { offset_s: 4900 };
      case "padspan_ha/walk_poses": return { kept: m.poses.length, stats: { readings: 120, poses: m.poses.length } };
      case "padspan_ha/walk_pins": return { ok: true };
      case "padspan_ha/walk_preview": return { count: 7, points: [], drift_m: [], flags: { outside: 2, floor_mismatch: 0 }, stats: {} };
      case "padspan_ha/walk_save": return { walk_id: "ar_9", added: 7 };
      case "padspan_ha/walk_cancel": return { ok: true };
      default: throw new Error(`unknown ${m.type}`);
    }
  };
  const types = () => calls.filter((m) => m.type !== "padspan_ha/walk_scan_log").map((m) => m.type.replace("padspan_ha/", ""));
  const startCall = () => calls.find((m) => m.type === "padspan_ha/walk_start");
  const log5 = {}, doc5 = fakeDoc({ makeGl: () => fakeGl(log5) });
  const { run } = startWith(log5, doc5, { env: { callWS, addresses: ["AA:BB:CC:00:00:01"], deviceId: "phone", depth: true, house: SW.scanHouse }, win: { performance: { now: () => clock.t * 1000 } } });
  await settle(log5);
  const root5 = doc5.body.children[0];
  const tick = async (ms, x = 3.5, z = 1.5) => { clock.t = ms / 1000 + 100; log5.next(ms, frameAt(x, z)); await new Promise((r) => setTimeout(r, 0)); };
  await tick(300);
  check("before the scan the recording is off and the overlay says to find the place first", byText(root5, "Record") === undefined || byText(root5, "Record").style.display === "none", texts(root5, /Find your place, then record/));
  check("the text says to find the place first", texts(root5, /Find your place, then record/).length === 1);
  await scanThrough(log5, root5, 5000);
  await tick(70600);
  check("after the scan the Record button shows, and the text says to walk", byText(root5, "Record").style.display === "" && texts(root5, /Walk through the house to record it/).length === 1);
  check("while recording is possible, Place again is still on", byText(root5, "Place again").disabled === false);
  byText(root5, "Record").fire("click");
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  check("Record opens the walk on the server with the beacon's address and the device, and exchanges the clock", types()[0] === "walk_start" && startCall().addresses[0] === "AA:BB:CC:00:00:01" && startCall().device_id === "phone" && types().filter((x) => x === "walk_ping").length === 5 && types().includes("walk_clock"), types());
  await tick(70900); await tick(71200);
  await tick(72600);                                         // two seconds after the start: the batch is due
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  const posesCall = calls.find((m) => m.type === "padspan_ha/walk_poses");
  check("while recording, each frame's pose goes to the server in a batch, in the phone's clock and the camera's frame", !!posesCall && posesCall.poses.length >= 2 && posesCall.poses.every((p) => p.ok === true && p.ay === 1.4 && typeof p.t === "number") && posesCall.walk_id === "ar_9", posesCall);
  await tick(72900);
  check("the overlay shows what the server counted", texts(root5, /Recording: 120 readings, \d+ poses/).length >= 1, texts(root5, /Recording|readings/));
  check("while recording, Place again is off, and Stop shows", byText(root5, "Place again").disabled === true && byText(root5, "Stop").style.display === "");
  byText(root5, "Stop").fire("click");
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0));
  const pinsCall = calls.find((m) => m.type === "padspan_ha/walk_pins");
  check("Stop sends the alignment as two pins, then asks for the preview", !!pinsCall && pinsCall.z_base === 0 && pinsCall.p1[0] === 0 && Math.abs(pinsCall.p2[0] - 1.5) < 1e-9 && types().at(-1) === "walk_preview", types());
  check("the overlay says how many points are to be saved and how many were left out", texts(root5, /7 points to save, 2 left out/).length === 1 && byText(root5, "Save").style.display === "" && byText(root5, "Discard").style.display === "", texts(root5, /points/));
  byText(root5, "Save").fire("click");
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  check("Save stores the walk and the overlay says so, with Undo", types().at(-1) === "walk_save" && texts(root5, /Saved 7 points/).length === 1 && byText(root5, "Undo").style.display === "");
  const before = calls.length;
  byText(root5, "Exit AR").fire("click");
  const out = await run;
  check("leaving after a save keeps the walk saved, closes nothing and reports the saved points", out.ok === true && out.saved === 7 && calls.length === before, [out.saved, calls.length, before]);
}
{
  // Leaving in the middle of a recording closes the walk on the server.
  const calls = [], clock = { t: 100 };
  const callWS = async (m) => { calls.push(m.type.replace("padspan_ha/", "")); return m.type.endsWith("start") ? { walk_id: "ar_8" } : m.type.endsWith("ping") ? { server_time: 1 } : { ok: true, kept: 0, stats: {} }; };
  const log6 = {}, doc6 = fakeDoc({ makeGl: () => fakeGl(log6) });
  const { run } = startWith(log6, doc6, { env: { callWS, addresses: ["A"], depth: true, house: SW.scanHouse }, win: { performance: { now: () => clock.t * 1000 } } });
  await settle(log6);
  const root6 = doc6.body.children[0];
  await scanThrough(log6, root6, 1000);
  log6.next(70600, frameAt(3.5, 1.5));
  byText(root6, "Record").fire("click");
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  byText(root6, "Exit AR").fire("click");
  const out = await run;
  check("leaving in the middle of a recording closes the walk on the server", out.ok === true && calls.at(-1) === "walk_cancel" && out.saved === 0, calls);
  const log7 = {}, doc7 = fakeDoc({ makeGl: () => fakeGl(log7) });
  const { run: run7 } = startWith(log7, doc7, {});
  await settle(log7);
  log7.next(300, frameAt(3.5, 1.5));
  const root7 = doc7.body.children[0];
  check("without the server's commands the walk shows no recording at all", byText(root7, "Record").parent.style.display === "none" && find(root7, (n) => n.tag === "div" && /Find your place, then record/.test(n.textContentValue)).every((n) => n.style.display === "none"));
  byText(doc7.body.children[0], "Exit AR").fire("click");
  await run7;
}

{
  // ── the scan, on the page: the person turns on the spot, the depth map is read, and the fit places the house ──
  const { F, scanHouse, pos, proj, yawQ, truth, turning } = SW;

  // The pure steps.
  const w0 = { ...W.newWalk(MODEL, true, { x_m: 3, y_m: 1.5, floor_id: "down" }), house: scanHouse };
  let sc = { samples: [], ...W.idleScan() };
  // A look reads the grid round the camera's centre, as the session does.
  const line0 = FITM.lookGrid(proj);
  const look = (yaw, pitch) => { const f = turning(yaw, pitch), vw = f.getViewerPose().views[0], di = f.getDepthInformation(vw); return line0.map((g) => ({ u: g.u, v: g.v, depth: di.getDepthInMeters(g.u, g.v) })); };
  sc = W.scanAdd(sc, { projectionMatrix: proj, orientation: yawQ(0) }, look(0), [0, 1.4, 0], 1000);
  check("one look adds its samples to the scan and to its voxel map, and keeps scanning in the stage of the floor", sc.state === "scanning" && sc.n >= 70 && sc.n <= 81 && sc.n === sc.samples.length && sc.vox.looks === 1 && sc.vox.vox.size > 20 && sc.looks.length === 1 && sc.looks[0].d.length === 81 && sc.looks[0].q.length === 4 && sc.proj.length === 4 && sc.cover < 0.3 && sc.count === 1 && sc.stage === "floor" && W.scanOverlay(sc) instanceof Float32Array && W.scanOverlay(sc).length === 0, [sc.n, sc.count, sc.stage]);
  check("the scan's samples and voxel map are its own, added to in place: a look copies nothing, and a phone that moves is no fault", (() => { const a = W.scanAdd({ samples: [], ...W.idleScan() }, { projectionMatrix: proj, orientation: yawQ(0) }, look(0), [0, 1.4, 0], 1000), b = W.scanAdd(a, { projectionMatrix: proj, orientation: yawQ(0.02) }, look(0.02), [0.3, 1.5, -0.2], 1090); return b.samples === a.samples && b.vox === a.vox && b.looks === a.looks && b.looks.length === 2 && b.n === b.samples.length && b.vox.looks === 2 && b.moved === undefined && W.idleScan().moved === undefined && near(b.samples.at(-1).off, [0.3, 0.1, -0.2], 1e-9); })());
  for (let i = 1; i < 280; i++) sc = W.scanAdd(sc, { projectionMatrix: proj, orientation: yawQ(i * 0.04) }, look(i * 0.04), [0, 1.4, 0], 1000 + i * 90);
  check("turning all the way round does not end the scan: the person ends it, or the live fit, or the time limit", sc.state === "scanning" && sc.cover >= 0.95 && sc.n > 20000 && sc.count === 280 && sc.looks.length === 280 && W.SCAN_DONE_COVER === undefined && W.SCAN_MIN_SAMPLES === undefined, [sc.state, sc.cover, sc.n]);
  check("the way round is counted look by look, and gives what a count of all the samples gives", sc.coverBins.length === 24 && sc.cover === FITM.coverage(sc.samples) && FITM.coverageOf(FITM.coverageAdd(FITM.coverageAdd(new Array(24).fill(0), sc.samples.slice(0, 900)), sc.samples.slice(900))) === sc.cover);
  check("the voxels that the screen shows are the confident ones of the map, made again every 250 ms", W.SCAN_VIEW_EVERY_MS === 250 && sc.viewAt === 1000 + 279 * 90 && W.scanOverlay(sc) === sc.view3d && sc.view3d.length >= 3 * 100 && sc.view3d.length === FITM.voxelPoints(sc.vox, sc.start).length, sc.view3d.length);
  check("the samples that the scan keeps are capped, the count of samples goes on, and the voxel map keeps what the older looks read", (() => { let s = { samples: [], ...W.idleScan() }; const pts = look(0); for (let i = 0; i < 520; i++) s = W.scanAdd(s, { projectionMatrix: proj, orientation: yawQ(0) }, pts, [0, 1.4, 0], 1000 + i * 90); return W.SCAN_MAX_SAMPLES === 32400 && s.samples.length <= W.SCAN_MAX_SAMPLES * 1.25 && s.samples.length >= W.SCAN_MAX_SAMPLES && s.n === 520 * pts.filter((p) => p.depth >= FITM.MIN_DEPTH_M && p.depth <= FITM.MAX_DEPTH_M).length && s.n > s.samples.length && s.vox.looks === 520 && s.looks.length === 520 && s.state === "scanning"; })());
  sc = W.scanFinish(sc);
  check("Done ends a scan that has samples, and cancels one that has under 8", sc.state === "fitting" && W.scanFinish({ samples: [1, 2, 3], ...W.idleScan(), state: "scanning" }).state === "idle");
  check("a scan that goes on past its time ends too", W.scanAdd({ samples: [], ...W.idleScan(), began: 0 }, { projectionMatrix: proj, orientation: yawQ(0) }, look(0), [0, 1.4, 0], W.SCAN_MAX_MS + 1).state === "fitting" && W.SCAN_MAX_MS === 600000);
  const fit = W.scanFit(W.onPose(w0, { ...pose(0, 1.4, 0), q: yawQ(sc.samples.length ? 6 * 0.12 : 0) }), sc);
  check("the fit of the finished scan is within 10 cm of the true place", fit && Math.hypot(fit.x - truth.x, fit.y - truth.y) < 0.1, fit);
  check("a scan with no samples gives no fit, and the walk then says so", W.scanFit(w0, { samples: [] }) === null && W.scanApply(W.onPose(w0, pose(0, 1.4, 0)), { n: 0, cover: 0 }, null).scan.state === "failed");
  // The phone has moved and turned since the scan began: the place must still come from the pose that the scan was made at.
  const moved = W.onPose(w0, { ...pose(1.0, 1.4, 0.5), q: yawQ(2.0) });
  const applied = W.scanApply(moved, sc, fit);
  check("applying the fit places the walk on the fitted floor, and the scan is done", applied.scan.state === "done" && applied.floorId === "down" && ["sure", "unsure", "weak"].includes(applied.scan.verdict), applied.scan);
  check("the fit locks the alignment at once, with no accept step", applied.phase === "aligned" && applied.locked !== null && applied.showHouse === true && W.stageOf(applied) === "aligned", applied.phase);
  const cT = Math.cos(fit.turn), sT = Math.sin(fit.turn), atStart = G.toHouse(applied.locked, 0, 1.4, 0), atMoved = G.toHouse(applied.locked, 1.0, 1.4, 0.5);
  check("the locked alignment puts the scan's own pose at the fitted place, whatever the phone does after", near([atStart[0], atStart[1]], [fit.x, fit.y], 1e-6), atStart);
  check("and the phone's later place follows the fit's turn, so the angle holds", near([atMoved[0], atMoved[1]], [fit.x + cT * 1.0 - sT * 0.5, fit.y + sT * 1.0 + cT * 0.5], 1e-6), atMoved);
  // The person places nothing: a walk that starts on the wrong floor, with PadSpan's estimate there, still finds the floor where the walls fit.
  const upWalk = { ...W.newWalk(MODEL, true, { x_m: 1, y_m: 1.5, floor_id: "up" }), house: scanHouse };
  const upFit = W.scanFit(upWalk, sc);
  check("a walk that starts on the wrong floor finds the floor where the walls fit, and goes to it", upWalk.floorId === "up" && upFit && upFit.floorId === "down" && Math.hypot(upFit.x - truth.x, upFit.y - truth.y) < 0.15 && W.scanApply(upWalk, sc, upFit).floorId === "down", upFit);
  check("the whole floor is searched when no radius is given, from a centre that only prices distance", W.ESTIMATE_PRIOR_PER_M2 > 0 && W.ESTIMATE_PRIOR_PER_M2 <= 0.001 && upWalk.estimate && upWalk.estimate.floorId === "up", upWalk.estimate);
  // The ceiling that the sensor read tells the floors apart: readings that look up give a ceiling height, against the house's.
  const upRay = (h) => ({ dir: [0, 0.6, -0.8], scale: 1, depth: (h - 1.4) / 0.6, off: [0, 0, 0] });
  check("a ceiling read at the house's own height gives a gap of 0, and one read 0.4 m lower gives 0.4", near([W.ceilingGap(w0, 0, { x: 3.1, y: 1.4 }, { samples: Array.from({ length: 6 }, () => upRay(2.5)) }, 1.4)], [0], 1e-9) && near([W.ceilingGap(w0, 0, { x: 3.1, y: 1.4 }, { samples: Array.from({ length: 6 }, () => upRay(2.1)) }, 1.4)], [0.4], 1e-9));
  check("under 5 upward readings, or none that is over 1.9 m, gives no gap", W.ceilingGap(w0, 0, { x: 3.1, y: 1.4 }, { samples: [upRay(2.5), upRay(2.5)] }, 1.4) === null && W.ceilingGap(w0, 0, { x: 3.1, y: 1.4 }, { samples: Array.from({ length: 6 }, () => upRay(1.8)) }, 1.4) === null && W.ceilingGap(w0, 0, { x: 3.1, y: 1.4 }, { samples: Array.from({ length: 6 }, () => ({ dir: [0, 0, -1], scale: 1, depth: 2, off: [0, 0, 0] })) }, 1.4) === null);
  const manyLooks = Array.from({ length: 8100 }, (_, i) => ({ ...sc.samples[0], t: Math.floor(i / 81) }));
  const recorded = W.scanRecord(applied, { ...sc, samples: manyLooks }, fit, []).samples;
  check("the scan's record holds at most about 1620 samples, in whole looks spread over the scan: each look that it keeps has all its 81 points", W.RECORD_MAX_SAMPLES === 1620 && recorded.length === 1620 && recorded.length % 81 === 0 && recorded[recorded.length - 1][8] >= 95, [recorded.length, recorded.at(-1) && recorded.at(-1)[8]]);
  check("samples with no time are an even pick instead", W.scanRecord(applied, { ...sc, samples: Array.from({ length: 8100 }, () => sc.samples[0]).map((s) => ({ ...s, t: undefined })) }, fit, []).samples.length === 1620);
  const recLooks = W.scanRecord(applied, sc, fit, []), l0 = recLooks.looks[0], l9 = recLooks.looks[9];
  check("the record holds the looks as they were read: the grid, the projection's four values, and for each look its time, the camera's turn and place, its grid's count of rows, and the depth at each point of the grid as text", recLooks.version === 3 && recLooks.grid.deg === 10 && recLooks.grid.side === 9 && near(recLooks.proj, [proj[0], proj[5], proj[8], proj[9]], 1e-4) && recLooks.looks.length === 280 && l0.length === 10 && l0[8] === 9 && typeof l0[9] === "string" && l0[9].length === 162 && l0[0] === 0 && near(l9.slice(0, 1), [0.81], 1e-9) && near(l9.slice(1, 5), [yawQ(0.36).x, yawQ(0.36).y, yawQ(0.36).z, yawQ(0.36).w], 1e-4) && near(l9.slice(5, 8), [0, 0, 0], 1e-9) && near(FITM.recordLook(recLooks, l9).depths, look(0.36).map((p) => p.depth), 0.006) && FITM.recordLook(recLooks, l9).side === 9 && FITM.recordLook(recLooks, l9).q.w === l9[4], [recLooks.looks.length, l0.length]);
  const longScan = { ...sc, looks: Array.from({ length: 2000 }, (_, i) => ({ ...sc.looks[0], t: i })) };
  const fourPoints = [0, -1, undefined, 2.004].map((depth) => ({ u: 0.5, v: 0.5, depth })), scFour = W.scanAdd({ samples: [], ...W.idleScan() }, { projectionMatrix: proj, orientation: yawQ(0) }, fourPoints, [0, 1.4, 0], 1000);
  check("the record holds at most 900 looks, spread over the scan, and a depth with no reading is 0", W.RECORD_MAX_LOOKS === 900 && W.scanRecord(applied, longScan, fit, []).looks.length === 900 && W.scanRecord(applied, longScan, fit, []).looks.at(-1)[0] > 1990 && scFour.looks[0].side === 2 && Array.from(scFour.looks[0].d).join() === "0,0,0,200" && W.scanRecord(applied, { ...sc, looks: scFour.looks }, fit, []).looks[0][9] === "0000005k", [scFour.looks[0]]);
  // A look of a denser grid: every reading goes into the voxel map, and the list of samples takes 9 by 9 points of it.
  const grid17 = FITM.lookGrid(proj, 10, 17), look17 = (yaw) => { const f = turning(yaw), vw = f.getViewerPose().views[0], di = f.getDepthInformation(vw); return grid17.map((g) => ({ u: g.u, v: g.v, depth: di.getDepthInMeters(g.u, g.v) })); };
  const d0 = W.scanAdd({ samples: [], ...W.idleScan() }, { projectionMatrix: proj, orientation: yawQ(0) }, look17(0), [0, 1.4, 0], 1000);
  check("a look of 17 by 17 points puts every reading into the voxel map, and 9 by 9 points of it into the list of samples", d0.n > 200 && d0.n <= 289 && d0.samples.length > 60 && d0.samples.length <= 81 && d0.looks[0].side === 17 && d0.looks[0].d.length === 289 && d0.looks[0].d instanceof Uint16Array && d0.vox.looks === 1, [d0.n, d0.samples.length]);
  // The scan's lists and its voxel map are added to in place, so each count is taken before the next look.
  const mostHits = (s) => Math.max(...s.vox.read.map(([, v]) => v.hit)), most0 = mostHits(d0);
  const d1 = W.scanAdd(d0, { projectionMatrix: proj, orientation: yawQ(0.01) }, look17(0.01), [0, 1.4, 0], 1030), nAfter = d1.samples.length, looksAfter = d1.vox.looks, most1 = mostHits(d1);
  const d2 = W.scanAdd(d1, { projectionMatrix: proj, orientation: yawQ(0.02) }, look(0.02), [0, 1.4, 0], 1060);
  check("a look that comes under 50 ms after the last kept one adds its readings to the voxel map and none to the list of samples", W.SCAN_KEEP_EVERY_MS === 50 && nAfter <= 81 && d1.n > nAfter && looksAfter === 2 && d1.keptAt === 1000 && d2.keptAt === 1060 && d2.samples.length > nAfter && d2.looks.length === 3 && d2.looks[2].side === 9, [nAfter, d2.samples.length]);
  check("a voxel counts two looks that come 30 ms apart as one look, and looks 60 ms apart as two", FITM.LOOK_GAP_S === 0.05 && most0 === 1 && most1 === 1 && mostHits(d2) === 2, [most0, most1, mostHits(d2)]);
  const recMixed = W.scanRecord(applied, { ...sc, looks: d2.looks }, fit, []);
  check("a record of looks with grids of two sizes holds each look's own grid, and its largest as the record's", recMixed.grid.side === 17 && recMixed.looks.map((l) => l[8]).join() === "17,17,9" && recMixed.looks[0][9].length === 578 && near(FITM.recordLook(recMixed, recMixed.looks[0]).depths, look17(0).map((p) => (p.depth > 0 ? p.depth : 0)), 0.006));
  // The scan's own list of looks stays bounded: at 1800 looks every second one goes, and from then on every second look is left out.
  let many = { samples: [], ...W.idleScan() };
  for (let i = 0; i < 2000; i++) many = W.scanAdd(many, { projectionMatrix: proj, orientation: yawQ(0) }, fourPoints, [0, 1.4, 0], 1000 + i * 60);
  check("the scan's list of looks holds at most 1800 looks, spread over the whole scan", W.SCAN_MAX_LOOKS === 1800 && many.lookStep === 2 && many.looks.length === 900 + 100 && many.looks[0].t === 0 && near([many.looks[1].t, many.looks.at(-1).t], [0.12, 1999 * 0.06], 1e-9), [many.lookStep, many.looks.length]);
  const dense = Array.from({ length: 1800 }, (_, i) => ({ t: i, q: [0, 0, 0, 1], off: [0, 0, 0], side: 25, d: new Uint16Array(625).fill(250) }));
  check("the record takes fewer looks where their grids are large, so that their text fits", W.recordLookCount(dense) === Math.floor(W.RECORD_LOOKS_BYTES / (70 + 1250)) && W.recordLookCount(dense) < 500 && W.recordLookCount(longScan.looks) === 900 && W.recordLookCount([]) === 0 && W.scanRecord(applied, { ...sc, looks: dense }, fit, []).looks.length === W.recordLookCount(dense), W.recordLookCount(dense));
  check("a record of the longest scan at the densest grid stays under the server's size limit", JSON.stringify(W.scanRecord(applied, { ...sc, looks: dense, samples: manyLooks }, fit, [])).length < W.RECORD_MAX_BYTES, JSON.stringify(W.scanRecord(applied, { ...sc, looks: dense, samples: manyLooks }, fit, [])).length);
  check("a record can be made with half the samples and half the looks, for one that is over the server's size limit", W.scanRecord(applied, { ...longScan, samples: manyLooks }, fit, [], 0.5).samples.length === 810 && W.scanRecord(applied, longScan, fit, [], 0.5).looks.length === 450 && W.RECORD_MAX_BYTES < 1000000);
  check("a record of the longest scan stays under the server's size limit", JSON.stringify(W.scanRecord(applied, { ...longScan, samples: manyLooks }, fit, [])).length < W.RECORD_MAX_BYTES, JSON.stringify(W.scanRecord(applied, { ...longScan, samples: manyLooks }, fit, [])).length);
  const rec0 = W.scanRecord(applied, { ...sc, fits: [{ x: 3.1, y: 1.4, turn: 0.7, floorId: "down", gap: 0.02, hiddenShare: 0.01 }] }, fit, []);
  // What a scan costs on the phone: the work of each look, the time between frames, and the page's memory.
  const pf = W.perfNew();
  for (const ms of [1, 2, 3, 4, 100]) W.perfAdd(pf, "look", ms);
  for (const ms of [33, 34, 33, 120, 33, NaN, -1]) W.perfAdd(pf, "frame", ms);
  W.perfHeap(pf, 80 * 1048576); W.perfHeap(pf, 95 * 1048576); W.perfHeap(pf, 90 * 1048576); W.perfHeap(pf, 0); W.perfHeap(pf, undefined);
  const ps = W.perfSummary(pf);
  check("the scan's cost gives the count, the median, the 95th percentile and the largest of the looks and of the frames, the slow frames, and the memory's first, largest and last value", JSON.stringify(ps) === JSON.stringify({ look_ms: { n: 5, median: 3, p95: 100, max: 100 }, frame_ms: { n: 5, median: 33, p95: 120, max: 120 }, slow_frames: 1, heap_mb: { start: 80, max: 95, end: 90 } }), ps);
  check("a scan with no look and a browser that gives no memory have no numbers there", JSON.stringify(W.perfSummary(W.perfNew())) === JSON.stringify({ look_ms: null, frame_ms: null, slow_frames: 0, heap_mb: null }));
  check("the cost keeps the newest 600 times for its median, and counts every one", (() => { const p = W.perfNew(); for (let i = 0; i < 700; i++) W.perfAdd(p, "look", i < 100 ? 50 : 1); const s = W.perfSummary(p); return W.PERF_KEEP === 600 && p.look.length === 600 && s.look_ms.n === 700 && s.look_ms.median === 1 && s.look_ms.max === 50; })());
  const recCost = W.scanRecord(applied, { ...sc, ended: "cancelled", perf: ps }, null, []);
  check("the record holds how the scan ended and what it cost, and a cancelled scan's record has no fit", recCost.ended === "cancelled" && recCost.fit === null && recCost.perf.look_ms.median === 3 && recCost.perf.heap_mb.max === 95 && recCost.looks.length === 280, [recCost.ended, recCost.perf]);
  // The frame rate sets the grid and the time between looks. Each case runs made-up frames: frameOf gives the next frame's time from the
  // rate state, so that a case can make the frames slower at a level.
  const runRate = (frameOf, seconds, r = W.rateNew()) => { let now = 0; const seen = [], ups = []; while (now < seconds * 1000) { const ms = frameOf(r, now), was = r.level; now += ms; W.rateFrame(r, ms, now); if (r.level > was) ups.push(now); seen.push(r.level); } return { r, seen, ups }; };
  const TOP = W.RATE_LEVELS.length - 1, rising = (seen) => seen.every((v, i) => i === 0 || v >= seen[i - 1]);
  const steady = runRate(() => 33, 40);
  check("a scan starts at 9 by 9 points every second frame, and frames that stay good take it up one level at a time to 25 by 25 points each frame", W.RATE_LEVELS[W.RATE_START].side === 9 && W.RATE_LEVELS[W.RATE_START].everyMs === 60 && W.RATE_LEVELS[TOP].side === 25 && W.RATE_LEVELS[TOP].everyMs === 30 && W.rateNew().level === 2 && steady.r.level === TOP && steady.r.count === TOP - 2 && rising(steady.seen) && steady.ups.every((at, i) => i === 0 || at - steady.ups[i - 1] >= W.RATE_UP_HOLD_MS), [steady.r.level, steady.ups]);
  const stalled = runRate((r, now) => (now > 5000 && now < 5040 ? 350 : 33), 40);
  check("one stalled frame changes nothing: the level only rises, as with no stall", stalled.r.level === TOP && stalled.r.count === steady.r.count && rising(stalled.seen), [stalled.r.level, stalled.r.count]);
  const band = runRate((r, now) => (now < 1100 ? 33 : 38), 30);
  check("frames between the two limits change no level", band.r.level === 2 && band.r.count === 0 && W.RATE_UP === 1.1 && W.RATE_DOWN === 1.25, [band.r.level, band.r.median, band.r.best]);
  // The frames slow from 33 ms to 45 ms at level 5 and above: the scan settles at level 4, and tries level 5 again after 10 s, 20 s, 40 s.
  // The first two rises reach levels 3 and 4, and each later rise is a try of level 5.
  const loaded = runRate((r) => (r.level >= 5 ? 45 : 33), 120), tries = loaded.ups.slice(2), gaps = tries.slice(1).map((at, i) => at - tries[i]);
  check("a level that slows the frames goes down after a second, and is tried again only after 10 s, then 20 s, then 40 s: the scan does not flip between two levels", Math.max(...loaded.seen) === 5 && loaded.r.level === 4 && loaded.r.fails[5] === 4 && loaded.r.levelMs[5] < 0.1 * 120000 && gaps.length === 3 && gaps.every((g, i) => g >= 10000 * 2 ** i && g < 10000 * 2 ** i + 6000), [loaded.r.fails, loaded.ups, gaps, loaded.r.levelMs]);
  const other = runRate((r, now) => (now < 2000 ? 33 : 50), 60);
  check("frames that stay slow at the lowest level have another cause than the scan: their median becomes the best, and the level rises again", other.seen.includes(0) && other.r.level === TOP && other.r.best === 50, [other.r.level, other.r.best]);
  const heavy = runRate((r) => { W.rateLook(r, 0.02 * W.RATE_LEVELS[r.level].side ** 2); return 33; }, 60);
  check("a look whose work is over a quarter of a frame takes the level down, and a level whose look would take over 0.8 of that is not tried", W.RATE_LOOK_SHARE === 0.25 && heavy.r.level === 4 && heavy.r.count === 2 && Math.max(...heavy.seen) === 4, [heavy.r.level, heavy.r.count]);
  const aim = W.aimBox(proj);
  check("no grid is finer than the depth map: the highest level is the one whose steps are a pixel or more", W.rateMaxLevel(aim, 0, 0) === TOP && W.rateMaxLevel(aim, 160, 90) === W.rateMaxLevel(aim, 90, 160) && W.RATE_LEVELS[W.rateMaxLevel(aim, 160, 90)].side - 1 <= Math.sqrt(aim.width * aim.height * 14400) + 1 && W.rateMaxLevel(aim, 16, 9) === 0 && W.rateNew(1).level === 1, [W.rateMaxLevel(aim, 160, 90), Math.sqrt(aim.width * aim.height * 14400)]);
  // Looks that read the same depth map again: at the top level every second look repeats the look before.
  const depthsOfLook = (k) => Array.from({ length: 625 }, (_, i) => ({ depth: 1 + ((i + k) % 100) / 100 }));
  const rep = W.rateNew(); rep.level = TOP;
  for (let i = 0; i < 40 && rep.level === TOP; i++) W.rateDepths(rep, depthsOfLook(i >> 1), 1000 + i * 33);
  const fresh2 = W.rateNew(); fresh2.level = TOP;
  for (let i = 0; i < 60; i++) W.rateDepths(fresh2, depthsOfLook(i), 1000 + i * 33);
  const rep6 = W.rateNew(); rep6.level = TOP - 1;
  for (let i = 0; i < 60; i++) W.rateDepths(rep6, depthsOfLook(i >> 1), 1000 + i * 66);
  check("a level whose looks read the same depth map again in over a quarter of 30 looks goes away, and the scan takes the level below, which reads half as often", rep.level === TOP - 1 && rep.max === TOP - 1 && rep.repeated.level === TOP && rep.repeated.every_ms === 30 && rep.repeated.looks === 30 && rep.repeated.repeats === 15 && fresh2.level === TOP && fresh2.repeats === 0 && fresh2.pairs === 59 && rep6.level === TOP - 1 && rep6.repeats === 30 && rep6.repeated === null, [rep.repeated, fresh2.pairs, rep6.repeats]);
  const rs = W.rateSummary(loaded.r), psRate = W.perfSummary(pf, loaded.r);
  check("the rate's numbers go into the scan's cost: the level, its grid and time between looks, the frame times, the changes, the seconds at each level and the repeats", rs.level === 4 && rs.side === 17 && rs.every_ms === 60 && rs.frame_median === 33 && rs.frame_best === 33 && rs.changes === loaded.r.count && rs.levels.map((l) => l.level).join() === "2,3,4,5" && rs.log.length === rs.changes && rs.log[0][1] === 3 && rs.depth_looks === 0 && rs.repeated === null && JSON.stringify(psRate.rate) === JSON.stringify(rs) && W.perfSummary(pf).rate === undefined, rs);
  // The wall band counts from the floor that the scan found. The test's hits lie 1.0 m to 1.4 m over the session's floor, so a found
  // floor 1 m higher puts them under the band, and no hit is left.
  check("the fit's wall hits count their band from the found floor, and the record's hits do too", (() => { const high = { ...sc, floor: { confident: true, y: 1.0, height: 0.4, looks: 20, spread: 0.01, extent: 1 } }; const a = FITM.voxelHits(sc.vox).length, b = FITM.voxelHits(sc.vox, 1.0).length, r = W.scanRecord(applied, high, fit, []); return a > 50 && b === 0 && r.hits.length === 0 && W.scanRecord(applied, sc, fit, []).hits.length === a && W.scanFit(w0, high) === null; })());
  check("a background fit's record also holds the count of its hits, its time in the scan and how long it took, where the session gave them", JSON.stringify(W.scanRecord(applied, { ...sc, fits: [{ x: 3.1, y: 1.4, turn: 0.7, floorId: "down", gap: 0.02, hiddenShare: 0.01, n: 240, t: 12.3456, ms: 85 }] }, fit, []).live_fits) === JSON.stringify([{ x: 3.1, y: 1.4, turn: 0.7, floor: "down", gap: 0.02, hidden_share: 0.01, n: 240, t: 12.346, ms: 85 }]));
  check("the record holds the wall hits that the fit used, the voxel map's size, and each fit that ran while the scan went on", rec0.hits.length === FITM.voxelHits(sc.vox).length && rec0.hits.length > 50 && rec0.hits[0].length === 6 && rec0.voxels.count === sc.vox.vox.size && rec0.voxels.read === sc.vox.read.length && rec0.voxels.looks === sc.vox.looks && rec0.voxels.looks > 250 && rec0.voxels.size_m === FITM.VOXEL_M && rec0.ended === "done" && rec0.perf === null && JSON.stringify(rec0.live_fits) === JSON.stringify([{ x: 3.1, y: 1.4, turn: 0.7, floor: "down", gap: 0.02, hidden_share: 0.01 }]) && W.scanRecord(applied, { samples: [], start: [0, 1.4, 0] }, null, []).hits.length === 0, [rec0.hits.length, rec0.voxels, rec0.live_fits]);
  // The person may choose the room that the phone is in: only that room is searched.
  const inHall = W.scanFit(W.setRoom(w0, "Hall"), sc);
  check("with the room chosen, only that room is searched, and the place is in it", inHall && inHall.floorId === "down" && Math.hypot(inHall.x - truth.x, inHall.y - truth.y) < 0.15 && inHall.x >= -0.3 && inHall.x <= 4.3 && inHall.y >= -0.3 && inHall.y <= 3.3, inHall);
  const inKitchen = W.scanFit(W.setRoom(w0, "Kitchen"), sc);
  check("with another room chosen, the best place lies inside that room", inKitchen && inKitchen.x >= 3.7 && inKitchen.x <= 7.3 && inKitchen.y >= -0.3 && inKitchen.y <= 3.3, inKitchen);
  check("a room whose floor has no walls at the camera's height gives no fit", W.scanFit(W.setRoom(w0, "Loft"), sc) === null);
  check("the verdict comes from the fit alone: a scan that saw a part of a turn is not called narrow", W.scanApply(moved, { ...sc, cover: 0.2 }, fit).scan.verdict !== "narrow" && W.SCAN_NARROW_COVER === undefined, W.scanApply(moved, { ...sc, cover: 0.2 }, fit).scan.verdict);
  // Two stages that follow one another by themselves: the floor, and then the walls. Looks that tilt down read the floor.
  let fs = { samples: [], ...W.idleScan() };
  const stages = [];
  for (let i = 0; i < 80; i++) { fs = W.scanAdd(fs, { projectionMatrix: proj, orientation: yawQ(i * 0.02, -0.9) }, look(i * 0.02, -0.9), [0, 1.4, 0], 1000 + i * 100); stages.push(fs.stage); }
  check("a scan starts in the stage of the floor, and moves on to the walls by itself when the looks that tilt down agree on the floor's height", stages[0] === "floor" && fs.stage === "walls" && fs.floor.confident && near([fs.floor.y], [0], 0.03) && stages.indexOf("walls") > 3, [stages[0], fs.stage, fs.floor]);
  check("the stage stays at the walls once the floor is found", stages.slice(stages.indexOf("walls")).every((s) => s === "walls"));
  check("a scan that only looks level never finds the floor, and stays in the stage of the floor", (() => { let s = { samples: [], ...W.idleScan() }; for (let i = 0; i < 60; i++) s = W.scanAdd(s, { projectionMatrix: proj, orientation: yawQ(i * 0.02, -0.1) }, look(i * 0.02, -0.1), [0, 1.4, 0], 1000 + i * 100); return s.stage === "floor" && !s.floor.confident; })());
  const foundFloor = { confident: true, y: -0.12, height: 1.42, looks: 20 };
  check("the floor that the scan found sets the floor's level and the phone's height over it; with none, the session's floor at 0 stands", W.floorLevel(w0, { floor: foundFloor, start: [0, 1.3, 0] }) === -0.12 && near([W.cameraHeight(w0, { floor: foundFloor, start: [0, 1.3, 0] })], [1.42], 1e-9) && W.floorLevel(w0, { floor: { confident: false, y: 0.3 }, start: [0, 1.3, 0] }) === 0 && near([W.cameraHeight(w0, { start: [0, 1.3, 0] })], [1.3], 1e-9));
  check("the alignment takes the found floor's level, so the house's floor lies on the real floor", W.scanApply(moved, { ...sc, floor: foundFloor }, fit).locked.floorY === -0.12 && W.scanApply(moved, sc, fit).locked.floorY === 0);
  check("the record holds what the scan found of the floor", (() => { const r = W.scanRecord(applied, { ...sc, floor: foundFloor }, fit, []); return r.floor_found && r.floor_found.confident === true && r.floor_found.y === -0.12 && near([r.cam_h], [1.52], 1e-3); })());
  // The depth map is made from the camera's motion and trails the pose, so a look while the phone turns fast is skipped.
  const turnRate = (stepRad, ms) => { let s0 = W.scanAdd({ samples: [], ...W.idleScan() }, { projectionMatrix: proj, orientation: yawQ(0) }, look(0), [0, 1.4, 0], 1000); return W.scanAdd(s0, { projectionMatrix: proj, orientation: yawQ(stepRad) }, look(stepRad), [0, 1.4, 0], 1000 + ms); };
  const slow = turnRate(0.02, 100), fastTurn = turnRate(0.2, 100);
  check("a look while the phone turns slowly adds its points, and its time in the scan is kept", slow.fast === false && slow.n > 81 && slow.looks.length === 2 && slow.samples.at(-1).t === 0.1 && slow.rate < W.SCAN_FAST_DEG_S, [slow.n, slow.rate]);
  check("a look while the phone turns faster than 45 degrees a second adds nothing, and says so", fastTurn.fast === true && fastTurn.n <= 81 && fastTurn.vox.looks === 1 && fastTurn.looks.length === 1 && fastTurn.rate > W.SCAN_FAST_DEG_S && fastTurn.samples.length === fastTurn.n && fastTurn.samples.every((s) => s.t === 0), [fastTurn.n, fastTurn.rate]);
  check("a skipped look is not counted as coverage or as samples", fastTurn.n < slow.n, [fastTurn.n, slow.n]);
  check("the scan reads a grid of 9 by 9 points round the middle of the view, over 10 degrees each way", line0.length === 81 && FITM.GRID_SIDE === 9 && FITM.GRID_DEG === 10 && line0.every((g) => Math.abs(Math.atan(g.a)) <= (5 * Math.PI) / 180 + 1e-9 && Math.abs(Math.atan(g.b)) <= (5 * Math.PI) / 180 + 1e-9), line0.length);
  // The place while the scan runs: each background fit places the house, and the scan ends when the last fits agree and each is sure.
  const lf = (x, y, turn, extra = {}) => ({ x, y, turn, floorId: "down", gap: 0.02, hiddenShare: 0.01, ...extra });
  const st2 = W.fitStability([lf(3.1, 1.4, 0.7), lf(3.12, 1.41, 0.71)]), st3 = W.fitStability([lf(1, 1, 0), lf(3.1, 1.4, 0.7), lf(3.12, 1.41, 0.71), lf(3.15, 1.38, 0.69)]);
  check("under three fits the place is not steady, and three fits that agree within 0.25 m and 4 degrees on one floor, each with a margin and few hidden points, make it sure", W.STEADY_FITS === 3 && st2.steady === false && !st2.sure && st2.fits === 2 && st3.steady === true && st3.sure === true && st3.fits === 4 && st3.spread < 0.06 && st3.turnSpread < 0.03, [st2, st3]);
  check("fits that move, that turn, or that change floor are not steady", !W.fitStability([lf(3.1, 1.4, 0.7), lf(3.5, 1.4, 0.7), lf(3.1, 1.4, 0.7)]).steady && !W.fitStability([lf(3.1, 1.4, 0.7), lf(3.1, 1.4, 0.8), lf(3.1, 1.4, 0.7)]).steady && !W.fitStability([lf(3.1, 1.4, 0.7), lf(3.1, 1.4, 0.7, { floorId: "up" }), lf(3.1, 1.4, 0.7)]).steady);
  check("a turn compares across the full circle: 3.13 and -3.13 radians are 1.3 degrees apart", W.fitStability([lf(3.1, 1.4, 3.13), lf(3.1, 1.4, -3.13), lf(3.1, 1.4, 3.14)]).steady === true);
  check("a steady place whose fits have a small margin over the next place, or many points that a wall hides, is steady and not sure", (() => { const weak = W.fitStability([lf(3.1, 1.4, 0.7), lf(3.1, 1.4, 0.7, { gap: 0.001 }), lf(3.1, 1.4, 0.7)]), hid = W.fitStability([lf(3.1, 1.4, 0.7), lf(3.1, 1.4, 0.7), lf(3.1, 1.4, 0.7, { hiddenShare: 0.2 })]); return weak.steady && !weak.sure && hid.steady && !hid.sure && W.SURE_GAP === 0.005 && W.SURE_HIDDEN_SHARE === 0.08; })());
  const liveW = W.scanLive(moved, sc, fit), liveAt = G.toHouse(W.alignmentOf(liveW), 0, 1.4, 0);
  check("a background fit places the house at once, while the scan runs: the house shows at the fit, and nothing is locked yet", liveW.liveAlign !== null && liveW.locked === null && liveW.phase === "place" && liveW.showHouse === true && liveW.floorId === "down" && near([liveAt[0], liveAt[1]], [fit.x, fit.y], 1e-6), [liveW.phase, liveAt]);
  check("the alignment of a fit is the one that the lock takes, and no fit or no first place gives none", JSON.stringify(W.alignmentFromFit(moved, sc, fit).al) === JSON.stringify(applied.locked) && W.alignmentFromFit(moved, sc, null) === null && W.alignmentFromFit(moved, { samples: [] }, fit) === null && W.scanLive(moved, sc, null) === moved);
  check("the lock takes the place of the live alignment, and Place again clears both", W.scanApply(liveW, sc, fit).liveAlign === null && W.scanApply(liveW, sc, fit).locked !== null && W.alignmentOf(W.placeAgain(W.scanApply(liveW, sc, fit))) === null && W.alignmentOf(W.placeAgain(liveW)) === null);
  const geoA = W.wallGeometry(w0, 0, 1.4), geoB = W.wallGeometry(w0, 0, 1.405), geoC = W.wallGeometry(w0, 0, 1.6);
  check("the house's walls at a height, with their distance grid and range index, are made once for a floor and a phone height and kept", geoA === geoB && geoA !== geoC && geoA.segs.length > 20 && geoA.df && geoA.index && W.wallGeometry({ ...w0 }, 0, 1.4) === geoA);

  // The whole session.
  const log8 = {}, doc8 = fakeDoc({ makeGl: () => fakeGl(log8) });
  const { run } = startWith(log8, doc8, { env: { depth: true, house: scanHouse, estimate: { x_m: 3.0, y_m: 1.6, floor_id: "down" } } });
  await settle(log8);
  const root8 = doc8.body.children[0];
  const tick = (ms, yaw) => log8.next(ms, turning(yaw));
  for (let i = 0; i < 100; i++) tick(300 * (i + 1), 0);                              // the camera tracks for a while
  check("with depth on and the camera tracking, the scan can start, and no long text stands there before it", byText(root8, "Find my place") !== undefined && byText(root8, "Find my place").disabled === false && texts(root8, /Turn slowly on the spot, all the way round, and/).length === 0);
  check("the house is hidden and the details are hidden before the scan", callsOf(log8, "drawArrays").length === 0 && byText(root8, "Show house") !== undefined && find(root8, (n) => n.style.display === "none" && n.style.cssText.includes("monospace")).length === 1 && texts(root8, /session started/).length === 0);
  byText(root8, "Find my place").fire("click");
  tick(31000, 0);
  check("a press starts the scan: Find my place goes, and Done and Cancel come", byText(root8, "Find my place").style.display === "none" && byText(root8, "Done").style.display === "" && byText(root8, "Cancel").style.display === "" && texts(root8, /Scanning: \d+ samples/).length >= 1, texts(root8, /Scanning|scan/));
  check("after one look no voxel is confident, so nothing is drawn over the camera: a voxel that few looks read is invisible", callsOf(log8, "drawArrays").length === 0);
  for (let i = 1; i <= 8; i++) tick(31000 + i * 100, 0);
  const modes = callsOf(log8, "drawArrays").map((c) => c[1]);
  check("while it scans the house stays hidden, and only the confident voxels are drawn over the camera: no ray", !modes.includes("TRIANGLES") && !modes.includes("LINES") && callsOf(log8, "drawArrays").filter((c) => c[1] === "POINTS").at(-1)[3] >= 1, modes);
  check("a voxel is drawn as a square of its own size at its distance: the size at 1 m is the voxel's side in pixels, less the gap between blocks", near([uniform(log8, "uSize").at(-1)[2]], [FITM.VOXEL_M * 0.8 * proj[5] * 200 * 0.5], 1e-3), uniform(log8, "uSize").at(-1));
  check("the overlay is drawn without depth and with blending", callsOf(log8, "disable").some((c) => c[1] === "DEPTH_TEST"));
  const aim8 = find(root8, (n) => n.tag === "div" && /position:absolute/.test(n.style.cssText))[0];
  check("the aim square shows while the scan runs", !!aim8 && aim8.style.display === "" && parseFloat(aim8.style.width) > 5);
  byText(root8, "Cancel").fire("click");
  check("Cancel stops it and the scan button is back, and the aim square is gone", byText(root8, "Find my place").style.display === "" && texts(root8, /Scanning/).length === 0 && aim8.style.display === "none");
  // Done before the way round: the fit runs with what the scan has.
  byText(root8, "Find my place").fire("click");
  for (let i = 0; i < 40; i++) tick(31500 + i * 100, i * 0.06);                      // about a third of the way round
  check("a third of the way round, the scan goes on and does not end by itself", texts(root8, /Scanning: \d+ samples\. First the floor: tilt the phone down/).length >= 1 && byText(root8, "Done").style.display === "");
  byText(root8, "Done").fire("click");
  await waitFit(root8);
  tick(40000, 40 * 0.06);
  check("Done fits what the scan has, sets the place, and shows the house, with no demand for a full turn", texts(root8, /The phone is placed and locked at the most likely place/).length === 1 && texts(root8, /saw only/).length === 0 && byText(root8, "Hide house") !== undefined && callsOf(log8, "drawArrays").length >= 2, texts(root8, /place|scan|Scan/));
  // The scan that fits as it goes: the floor first, then the walls, with a fit in the background every 3 seconds. It goes on when the
  // place is sure, and the person ends it. The first scan locked the walk, so the person places again first.
  byText(root8, "Place again").fire("click");
  tick(40500, 40 * 0.06);
  check("Place again brings back the scan button, and hides the house", byText(root8, "Find my place") !== undefined && byText(root8, "Find my place").parent.style.display !== "none", texts(root8, /place|scan|Scan/));
  byText(root8, "Details").fire("click");
  byText(root8, "Find my place").fire("click");
  let t8 = 41000;
  for (let i = 0; i < 60; i++) { t8 += 100; log8.next(t8, turning(i * 0.02, -0.9)); }
  check("when the looks that tilt down agree on the floor, the overlay says that the floor is found, asks for the walls, and warns of mirrors", texts(root8, /Floor found: the phone is 1\.4\d m above it\. Now the walls: aim the square at them/).length === 1 && texts(root8, /Keep the square off mirrors, windows and shiny surfaces/).length === 1 && texts(root8, /The scan goes on, and the fit improves as you move through the house\. Press Done when the house lies on the real walls\./).length === 1, texts(root8, /Floor|Scanning/));
  const drawsBefore = callsOf(log8, "drawArrays").length;
  let turns = 0, sawLive = false, sawStatus = "";
  for (; turns < 1000 && texts(root8, /The place is sure: the walls fit it\./).length === 0; turns++) {
    t8 += 90; tick(t8, turns * 0.04);
    if (turns % 12 === 11) {
      // A background fit works in slices between the frames, so the test gives it time after each second of the scan.
      await new Promise((r) => setTimeout(r, 60));
      if (texts(root8, /Now the walls/).length) {
        sawLive = sawLive || callsOf(log8, "drawArrays").slice(drawsBefore).some((c) => c[1] === "TRIANGLES");
        sawStatus += texts(root8, /The place still changes|The place holds, but the match is weak|The place is sure/).length ? "s" : "";
      }
    }
  }
  check("when the last three fits agree and each is sure, the overlay says that the place is sure", texts(root8, /The place is sure: the walls fit it\./).length === 1 && turns < 1000, [turns, texts(root8, /live fit/)]);
  check("while the scan ran, the house showed at the latest fit, and the overlay said how the place stood", sawLive === true && sawStatus.length >= 1, [sawLive, sawStatus]);
  // The scan does not end by itself: it goes on for 12 more seconds, with more fits, until the person presses Done.
  for (let i = 0; i < 130; i++) { turns += 1; t8 += 90; tick(t8, turns * 0.04); if (i % 12 === 11) await new Promise((r) => setTimeout(r, 15)); }
  check("a sure place does not end the scan: it goes on, nothing is locked, and Done still shows", texts(root8, /placed and locked/).length === 0 && texts(root8, /Now the walls/).length === 1 && byText(root8, "Done").style.display === "" && byText(root8, "Place again").style.display === "none" && aim8.style.display === "");
  byText(root8, "Done").fire("click");
  check("Done locks the latest fit in the same moment, with no fit of its own", texts(root8, /The phone is placed and locked at the most likely place/).length === 1 && texts(root8, /Working out the place…/).length === 0, texts(root8, /place|Scanning|Floor/));
  tick(t8 + 500, turns * 0.04);
  check("the fit locks the walk: the label reads Place again, and the scan's buttons and the aim square are gone", byText(root8, "Place again") !== undefined && byText(root8, "Lock") === undefined && byText(root8, "Find my place").parent.style.display === "none" && aim8.style.display === "none");
  const logText8 = texts(root8, /scan done: the latest fit/)[0] || "";
  check("the log has each background fit and the end of the scan by hand, and the end ran no fit of its own", /live fit \d+: x [\d.-]+ y [\d.-]+ turn \d+° gap/.test(logText8) && /scan done by hand: \d+ samples/.test(logText8) && /scan done: the latest fit is the place, x/.test(logText8) && !/scan done by hand[\s\S]*scan fit by/.test(logText8) && !/the place is sure, \d+ samples/.test(logText8), logText8);
  check("the place that the scan locked is within 15 cm and 3 degrees of the true one", (() => { const m = /the latest fit is the place, x ([\d.-]+) y ([\d.-]+) turn (\d+)°/.exec(logText8); return !!m && Math.hypot(Number(m[1]) - truth.x, Number(m[2]) - truth.y) < 0.15 && Math.abs(Number(m[3]) - (truth.turn * 180) / Math.PI) <= 3; })(), logText8);
  byText(root8, "Details").fire("click");
  tick(t8 + 800, turns * 0.04);
  check("a second press hides the details again", texts(root8, /session started/).length === 0);
  byText(root8, "Exit AR").fire("click");
  await run;
{
  // ── the same room, with the session's plane detection: the walls come as planes, and the fit uses them ──
  const F2 = await import(pathToFileURL(join(WWW, "views", "ar_walk_fit.js")).href);
  const WALLS = [[0, 0, 6, 0], [6, 0, 6, 4], [6, 4, 0, 4], [0, 4, 0, 0], [2, 0, 2, 1.3], [4.5, 4, 4.5, 2.6]];
  const tris2 = [];
  const q4 = (a, b, c, d) => tris2.push(...a, ...b, ...c, ...a, ...c, ...d);
  for (const [x1, y1, x2, y2] of WALLS) q4([x1, y1, 0], [x2, y2, 0], [x2, y2, 2.5], [x1, y1, 2.5]);
  const pos2 = Float32Array.from(tris2);
  const house2 = { triangles: pos2.length / 9, pos: pos2, col: new Float32Array(pos2.length).fill(0.5), box: null };
  const T = { x: 3.1, y: 1.4, turn: 0.7 };
  const qmulP = (a, b) => ({ w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z, x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y, y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x, z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w });
  const planeOf = (x1, y1, x2, y2) => {
    const c = Math.cos(-T.turn), s = Math.sin(-T.turn), rel = (x, y) => [c * (x - T.x) - s * (y - T.y), s * (x - T.x) + c * (y - T.y)];
    const a = rel(x1, y1), b = rel(x2, y2), len = Math.hypot(b[0] - a[0], b[1] - a[1]), psi = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const q = qmulP({ x: 0, y: Math.sin(-psi / 2), z: 0, w: Math.cos(-psi / 2) }, { x: Math.SQRT1_2, y: 0, z: 0, w: Math.SQRT1_2 });
    return { orientation: "vertical", polygon: [{ x: -len / 2, y: 0, z: -1 }, { x: len / 2, y: 0, z: -1 }, { x: len / 2, y: 0, z: 1 }, { x: -len / 2, y: 0, z: 1 }],
      planeSpace: { transform: { position: { x: (a[0] + b[0]) / 2, y: 1.4, z: (a[1] + b[1]) / 2 }, orientation: q } } };
  };
  const planes = new Set([...WALLS.map((w) => planeOf(...w)), { orientation: "horizontal", polygon: [], planeSpace: { transform: { position: { x: 0, y: 0, z: 0 }, orientation: { x: 0, y: 0, z: 0, w: 1 } } } }]);
  const withPlanes = (frame) => ({ ...frame, detectedPlanes: planes, getPose: (sp) => ({ transform: sp.transform }) });
  const check_one = F2.planeSegment(planeOf(0, 0, 6, 0).planeSpace.transform, planeOf(0, 0, 6, 0).polygon);
  check("the test's planes give the walls' lengths back", check_one && near([check_one.len], [6], 1e-6), check_one);

  const log10 = {}, doc10 = fakeDoc({ makeGl: () => fakeGl(log10) });
  const sent10 = [];
  const { run } = startWith(log10, doc10, { env: { depth: true, house: house2, estimate: { x_m: 3.6, y_m: 1.0, floor_id: "down" }, callWS: async (m) => { sent10.push(m); return { saved: "x.json" }; } } });
  await settle(log10);
  const root10 = doc10.body.children[0];
  const stepFrame = (ms, yaw) => { const f = turning(yaw); log10.next(ms, withPlanes(f)); };
  for (let i = 0; i < 100; i++) stepFrame(300 * (i + 1), 0);
  byText(root10, "Details").fire("click");
  // A scan that the person cancels sends its record too, so that a scan with no good place can be replayed.
  byText(root10, "Find my place").fire("click");
  for (let i = 0; i < 30; i++) stepFrame(31000 + i * 90, i * 0.04);
  check("with the details on, a running scan shows what it costs: the work of a look, the time between frames and the memory", texts(root10, /look [\d.]+ ms, frame [\d.]+ ms, memory \? MB/).length === 1, texts(root10, /Hz/));
  check("and the count of rays in a look with the time between looks, which the frame rate sets", texts(root10, /81 rays every 60 ms/).length === 1, texts(root10, /rays every/));
  byText(root10, "Cancel").fire("click");
  for (let i = 0; i < 80 && !sent10.some((m) => m.type === "padspan_ha/walk_scan_log"); i++) await new Promise((r) => setTimeout(r, 25));
  const cancelled = sent10.find((m) => m.type === "padspan_ha/walk_scan_log");
  check("a cancelled scan with at least 20 looks sends its record, marked as cancelled, with no fit and with what the scan cost", !!cancelled && cancelled.record.ended === "cancelled" && cancelled.record.fit === null && cancelled.record.looks.length >= 20 && !!cancelled.record.perf && cancelled.record.perf.look_ms.n >= 20 && cancelled.record.perf.frame_ms.n >= 20 && cancelled.record.perf.frame_ms.median === 90 && cancelled.record.perf.heap_mb === null, cancelled && [cancelled.record.ended, cancelled.record.perf]);
  check("the log says what the cancelled scan cost", /scan cost: look median [\d.]+ ms, 95% [\d.]+ ms, most [\d.]+ ms over \d+ looks, frame median 90 ms, 29 of 29 frames over 50 ms, memory not given by the browser, \d+ voxels/.test(texts(root10, /scan cost/)[0] || ""), texts(root10, /scan cost/)[0]);
  sent10.length = 0;
  byText(root10, "Find my place").fire("click");
  for (let i = 0; i < 4; i++) stepFrame(35000 + i * 90, 0);
  byText(root10, "Cancel").fire("click");
  await new Promise((r) => setTimeout(r, 700));
  check("a scan that is cancelled after a few looks sends no record", sent10.length === 0);
  byText(root10, "Find my place").fire("click");
  for (let i = 0; i < 280; i++) stepFrame(41000 + i * 90, i * 0.04);
  byText(root10, "Done").fire("click");
  await waitFit(root10);
  stepFrame(70000, 279 * 0.04);
  const lg = texts(root10, /scan saved: start/)[0] || "";
  check("with planes detected, the whole floor is searched by depth, and the planes are kept for the record", /scan fit by depth x [\d.-]+ y [\d.-]+ turn \d+° floor down/.test(lg) && /scan saved: start .* 6 planes/.test(lg), lg);
  check("and the place that the search gives is within 15 cm of the true one", (() => { const m = /scan fit by depth x ([\d.-]+) y ([\d.-]+)/.exec(lg); return !!m && Math.hypot(Number(m[1]) - T.x, Number(m[2]) - T.y) < 0.15; })(), lg);
  // The record goes to the server a moment after the scan ends, apart from the end's own work.
  check("the record is not sent in the same moment as the scan ends", !sent10.some((m) => m.type === "padspan_ha/walk_scan_log"));
  for (let i = 0; i < 80 && !sent10.some((m) => m.type === "padspan_ha/walk_scan_log"); i++) await new Promise((r) => setTimeout(r, 25));
  const logged = sent10.find((m) => m.type === "padspan_ha/walk_scan_log");
  check("the scan's record goes to the server with its samples, its planes, its walls and its fit", !!logged && logged.record.samples.length > 50 && logged.record.hits.length > 20 && logged.record.planes.length === 6 && logged.record.segs.length > 20 && logged.record.fit && logged.record.fit.method === "depth" && logged.record.floor === "down" && logged.record.start.length === 3, logged && Object.keys(logged.record));
  check("the log says that the scan was saved before the math and how long the math took", /scan saved: start .* samples, 6 planes/.test(lg) && /turn \d+° .*, \d+ ms/.test(lg), lg);
  byText(root10, "Exit AR").fire("click");
  await run;
}
}
{
  // Without depth there is no scan at all.
  const log9 = {}, doc9 = fakeDoc({ makeGl: () => fakeGl(log9) });
  const { run } = startWith(log9, doc9, {});
  await settle(log9);
  log9.next(300, frameAt(3.5, 1.5));
  check("without depth the scan button and its text are hidden", byText(doc9.body.children[0], "Find my place").parent.style.display === "none");
  byText(doc9.body.children[0], "Exit AR").fire("click");
  await run;
}

console.log(JSON.stringify({ cases, failures }));
