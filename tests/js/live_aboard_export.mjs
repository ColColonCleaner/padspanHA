// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The 3D house as plain triangles (views/live_aboard_export.js, T0389 A324), read from a real three.js scene with no renderer.
//
// usage: live_aboard_export.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [WWW] = process.argv.slice(2);
const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const THREE = await import(pathToFileURL(join(WWW, "vendor", "three", "three.module.min.js")).href);
const X = await import(pathToFileURL(join(WWW, "views", "live_aboard_export.js")).href);
const near = (a, b, eps = 1e-5) => Math.abs(a - b) <= eps;
const mat = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, ...extra });

// A box 2 wide (x), 3 deep (z of the world) and 2.5 high (y of the world), its floor at height 1 of the world.
const group = new THREE.Group();
const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2.5, 3), mat(0xff0000));
box.position.set(10, 1 + 1.25, 20);
group.add(box);
let out = X.collectTriangles(THREE, [group]);
check("a box is 12 triangles", out.triangles === 12 && out.pos.length === 12 * 9 && out.col.length === 12 * 9, out.triangles);
check("the house's frame is (x, plan y, up): the world's (x, z, y)", near(out.box.x0, 9) && near(out.box.x1, 11) && near(out.box.y0, 18.5) && near(out.box.y1, 21.5) && near(out.box.z0, 1) && near(out.box.z1, 3.5), out.box);
check("a red box has red corners and no green or blue", Array.from({ length: out.col.length / 3 }, (_, i) => i).every((i) => out.col[3 * i] > 0.4 && out.col[3 * i + 1] === 0 && out.col[3 * i + 2] === 0));
const top = [], side = [], bottom = [];
for (let t = 0; t < 12; t++) { const zs = [2, 5, 8].map((k) => out.pos[t * 9 + k]); (zs.every((z) => near(z, 3.5)) ? top : zs.every((z) => near(z, 1)) ? bottom : side).push(out.col[t * 9]); }
check("the top of the box is lit more than its sides, and every side keeps some colour", top.length === 2 && bottom.length === 2 && side.length === 8 && Math.min(...top) > Math.max(...side) && Math.min(...side) > 0.3 && Math.abs(top[0] - bottom[0]) < 1e-6, [top, side]);

// A moved and turned group: the world matrices count.
const turned = new THREE.Group();
turned.rotation.y = Math.PI / 2;
turned.position.set(100, 0, 0);
const flat = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat(0x00ff00));
flat.rotation.x = -Math.PI / 2;                       // lies flat
turned.add(flat);
out = X.collectTriangles(THREE, [turned]);
check("the parents' matrices are applied, and a flat plane is at one height", out.triangles === 2 && near(out.box.z0, 0) && near(out.box.z1, 0) && near(out.box.x0, 99) && near(out.box.x1, 101), out.box);

// Instances, with their own matrices and colours.
const im = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat(0xffffff), 3);
const m4 = new THREE.Matrix4();
[0, 10, 20].forEach((x, i) => { m4.makeTranslation(x, 0.5, 0); im.setMatrixAt(i, m4); im.setColorAt(i, new THREE.Color(i === 1 ? 0x0000ff : 0xffffff)); });
out = X.collectTriangles(THREE, [im]);
check("an instanced mesh gives its instances", out.triangles === 36 && near(out.box.x0, -0.5) && near(out.box.x1, 20.5), [out.triangles, out.box]);
check("an instance takes its colour", (() => { const blue = out.pos.length && Array.from({ length: 12 }, (_, t) => 12 + t).map((t) => [out.col[t * 9], out.col[t * 9 + 1], out.col[t * 9 + 2]]); return blue.every((c) => c[0] === 0 && c[1] === 0 && c[2] > 0.4); })());

// What is left out.
const hidden = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0xffffff)); hidden.visible = false;
const parentHidden = new THREE.Group(); parentHidden.visible = false; parentHidden.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0xffffff)));
const glass = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0xffffff, { transparent: true, opacity: 0.2 }));
const tinted = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0xffffff, { transparent: true, opacity: 0.6 }));
const noMat = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat(0xffffff, { visible: false }));
const sprite = new THREE.Sprite();
out = X.collectTriangles(THREE, [hidden, parentHidden, glass, noMat, sprite]);
check("a hidden mesh, a hidden parent, glass, an invisible material and a sprite give nothing", out.triangles === 0 && out.box === null && out.skipped.glass === 1 && out.skipped.hidden === 1, out);
out = X.collectTriangles(THREE, [tinted]);
check("a half see-through material is kept", out.triangles === 12);
// The soft shadow under a piece of furniture: a black plane at an opacity of 0.42 whose round, soft shape comes from its picture. As
// plain triangles it is a black box on the floor, so it is left out. A solid material with a picture keeps its triangles.
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat(0x000000, { transparent: true, opacity: 0.42, map: new THREE.Texture() }));
const pictured = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat(0xffffff, { map: new THREE.Texture() }));
out = X.collectTriangles(THREE, [shadow, pictured]);
check("a see-through plane whose shape comes from its picture is left out, and a solid plane with a picture is kept", out.triangles === 2 && out.skipped.pictured === 1 && out.col[0] > 0.3, [out.triangles, out.skipped]);

// Indexed and non-indexed geometry, and vertex colours.
const g3 = new THREE.BufferGeometry();
g3.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]), 3));
g3.setAttribute("color", new THREE.BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), 3));
out = X.collectTriangles(THREE, [new THREE.Mesh(g3, new THREE.MeshBasicMaterial({ vertexColors: true }))]);
check("a bare triangle with vertex colours keeps one colour a corner", out.triangles === 1 && out.col[0] > 0.4 && out.col[1] === 0 && out.col[4] > 0.4 && out.col[3] === 0 && out.col[8] > 0.4, Array.from(out.col));
const degenerate = new THREE.BufferGeometry();
degenerate.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]), 3));
check("a triangle with no area is dropped", X.collectTriangles(THREE, [new THREE.Mesh(degenerate, mat(0xffffff))]).triangles === 0);
const capped = X.collectTriangles(THREE, [box], { maxTriangles: 5 });
check("a house over the cap stops at the cap and says so", capped.triangles === 5 && capped.skipped.over === 1, capped);
check("no roots is no triangles", X.collectTriangles(THREE, []).triangles === 0 && X.collectTriangles(THREE, null).triangles === 0);

console.log(JSON.stringify({ cases, failures }));
