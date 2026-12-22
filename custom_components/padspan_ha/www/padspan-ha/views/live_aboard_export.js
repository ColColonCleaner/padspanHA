// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The 3D house as plain triangles (T0389 A324), for a renderer other than Live Aboard's own: the AR walk draws the house over
// the phone's camera with its own few lines of WebGL. The function walks the floors' groups of the view (meshes, instanced
// meshes, each with its world matrix), keeps what is visible, not glass and not shaped by a picture, and gives each triangle's corners in the HOUSE's
// metres (x and y on the plan with y down, z up) and a colour that is the material's, lit by a fixed light from the triangle's
// normal. It reads three.js objects and creates none, so node runs it on a three.js scene with no renderer.
//
// Live Aboard's world is (plan x, height, plan y): world (x, y, z) is the house's (x, z, y).

const LIGHT = (() => { const v = [0.35, 0.8, 0.5], n = Math.hypot(...v); return v.map((c) => c / n); })();
export const SHADE_MIN = 0.45;            // a face turned away from the light still has this share of its colour
export const GLASS_BELOW = 0.35;          // a see-through material under this opacity is left out: it is a window, not a wall
const GREY = 0.7;

/** A float array that grows by doubling, so a house of some hundred thousand triangles is made with few copies. */
class Grow {
  constructor(n = 1 << 16) { this.a = new Float32Array(n); this.n = 0; }
  push3(x, y, z) {
    if (this.n + 3 > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = x; this.a[this.n++] = y; this.a[this.n++] = z;
  }
  done() { return this.a.slice(0, this.n); }
}

const toSrgb = (v) => Math.pow(Math.min(1, Math.max(0, v)), 1 / 2.2);

/** roots: the three.js groups to read (a floor's group each). opts.maxTriangles stops a house that is too big for a phone.
 *  Returns {pos, col, triangles, box: {x0, y0, z0, x1, y1, z1}, skipped: {hidden, glass, pictured, over}}, pos and col with 3 numbers a vertex. */
export function collectTriangles(THREE, roots, opts = {}) {
  const max = opts.maxTriangles || 800000;
  const pos = new Grow(), col = new Grow();
  const box = { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity };
  const skipped = { hidden: 0, glass: 0, pictured: 0, over: 0 };
  let triangles = 0;
  const inst = new THREE.Matrix4(), world = new THREE.Matrix4(), tint = new THREE.Color();
  const P = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], V = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

  const addMesh = (o) => {
    const material = Array.isArray(o.material) ? o.material[0] : o.material;
    if (!material || material.visible === false) { skipped.hidden += 1; return; }
    if (material.transparent && typeof material.opacity === "number" && material.opacity < GLASS_BELOW) { skipped.glass += 1; return; }
    // A see-through material with a picture takes its shape from the picture's own transparency, such as the soft round shadow under
    // a piece of furniture. The triangles carry no picture, so such a mesh would show as a box of the material's flat colour.
    if (material.transparent && (material.map || material.alphaMap)) { skipped.pictured += 1; return; }
    const g = o.geometry, at = g.attributes.position, index = g.index;
    const vcol = material.vertexColors && g.attributes.color ? g.attributes.color : null;
    const base = material.color ? [material.color.r, material.color.g, material.color.b] : [GREY, GREY, GREY];
    const count = o.isInstancedMesh ? o.count : 1;
    const nTri = index ? Math.floor(index.count / 3) : Math.floor(at.count / 3);
    for (let i = 0; i < count; i++) {
      if (o.isInstancedMesh) { o.getMatrixAt(i, inst); world.multiplyMatrices(o.matrixWorld, inst); } else world.copy(o.matrixWorld);
      const e = world.elements;
      let rgb = base;
      if (o.isInstancedMesh && o.instanceColor) { o.getColorAt(i, tint); rgb = [base[0] * tint.r, base[1] * tint.g, base[2] * tint.b]; }
      for (let t = 0; t < nTri; t++) {
        if (triangles >= max) { skipped.over += 1; return; }
        for (let k = 0; k < 3; k++) {
          const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
          const x = at.getX(vi), y = at.getY(vi), z = at.getZ(vi);
          // World (x, y, z) is the house's (x, z, y).
          const wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
          P[k][0] = wx; P[k][1] = wz; P[k][2] = wy;
          if (vcol) V[k][0] = vcol.getX(vi), V[k][1] = vcol.getY(vi), V[k][2] = vcol.getZ(vi);
        }
        const ux = P[1][0] - P[0][0], uy = P[1][1] - P[0][1], uz = P[1][2] - P[0][2];
        const vx = P[2][0] - P[0][0], vy = P[2][1] - P[0][1], vz = P[2][2] - P[0][2];
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (!(len > 1e-9)) continue;
        nx /= len; ny /= len; nz /= len;
        // LIGHT is in three.js's world (x, up, z), and n is in the house's (x, y, up): up is the light's second number.
        const shade = SHADE_MIN + (1 - SHADE_MIN) * Math.abs(nx * LIGHT[0] + nz * LIGHT[1] + ny * LIGHT[2]);
        for (let k = 0; k < 3; k++) {
          pos.push3(P[k][0], P[k][1], P[k][2]);
          const c = vcol ? [rgb[0] * V[k][0], rgb[1] * V[k][1], rgb[2] * V[k][2]] : rgb;
          col.push3(toSrgb(c[0] * shade), toSrgb(c[1] * shade), toSrgb(c[2] * shade));
          box.x0 = Math.min(box.x0, P[k][0]); box.x1 = Math.max(box.x1, P[k][0]);
          box.y0 = Math.min(box.y0, P[k][1]); box.y1 = Math.max(box.y1, P[k][1]);
          box.z0 = Math.min(box.z0, P[k][2]); box.z1 = Math.max(box.z1, P[k][2]);
        }
        triangles += 1;
      }
    }
  };
  const visit = (o) => {
    if (!o || o.visible === false) return;
    if ((o.isMesh || o.isInstancedMesh) && o.geometry && o.geometry.attributes && o.geometry.attributes.position) addMesh(o);
    for (const c of o.children || []) visit(c);
  };
  for (const r of roots || []) { if (r && r.updateMatrixWorld) r.updateMatrixWorld(true); visit(r); }
  if (!triangles) return { pos: new Float32Array(0), col: new Float32Array(0), triangles: 0, box: null, skipped };
  return { pos: pos.done(), col: col.done(), triangles, box, skipped };
}
