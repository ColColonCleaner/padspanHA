// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// Live Aboard's furniture models from Sweet Home 3D's libraries (Projects T0389 A225). The integration serves an
// imported library's files (house3d_models.py, MODELS_URL), and house3d_get hands the view the catalog entry of each
// model that a piece names (`models`: {url, items: {"<library>/<n>": {model, rotation, width_m, depth_m, height_m}}}).
// Each model is fetched and read once (obj_model.js) and shared by every piece that shows it. A piece of kind `model`
// shows a box at once, and the model in its place once the files are in, turned by the catalog's modelRotation and
// scaled to the piece's width, height and depth, with its front toward +z, as Sweet Home 3D draws it.

const O = await import(`./obj_model.js${new URL(import.meta.url).search}`);

let catalog = { url: "", items: {} };
const cache = new Map();                 // OBJ path -> Promise<{geometry, materials} | null>
const listeners = new Set();

/** The catalog entries that house3d_get handed over (its `models`), beside the ones held: an entry listed in the
 *  library but not saved in the house yet stays. */
export function setCatalog(c){
  const items = c && typeof c.items === "object" && c.items ? c.items : {};
  const url = c && typeof c.url === "string" ? c.url.replace(/\/+$/, "") : "";
  catalog = { url: url || catalog.url, items: { ...catalog.items, ...items } };
}
/** More entries beside the ones held (the library list's models, so a model placed from it draws before the house
 *  is saved and read again), and the files' URL when none is held yet. */
export function addItems(url, items){
  if (!catalog.url && typeof url === "string") catalog.url = url.replace(/\/+$/, "");
  if (items && typeof items === "object") catalog.items = { ...catalog.items, ...items };
}
/** A catalog entry by its key, or null. */
export function itemOf(key){
  return typeof key === "string" && Object.prototype.hasOwnProperty.call(catalog.items, key) ? catalog.items[key] : null;
}
/** fn() runs when a model or one of its pictures has come in, so the view draws again. Returns the way to stop it. */
export function onReady(fn){
  if (typeof fn !== "function") return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const tell = () => { for (const fn of listeners) { try { fn(); } catch (_) { /* a view gone */ } } };
// Models and pictures still on their way: the frame-time check waits until none is left (live_aboard.js), because
// each one read or shown inside the timed frames stretches them.
let pending = 0;
/** Whether a model or a picture is still loading. */
export function busy(){ return pending > 0; }

const urlOf = (path) => `${catalog.url}/${path.split("/").map(encodeURIComponent).join("/")}`;
async function text(path){
  const r = await fetch(urlOf(path), { credentials: "same-origin" });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.text();
}

/** The model of a catalog entry as {geometry, materials}, fetched and read once; null when it cannot be. */
export function loadModel(THREE, key){
  const item = itemOf(key);
  if (!item || typeof item.model !== "string" || !catalog.url) return Promise.resolve(null);
  const lib = key.split("/")[0];
  const objPath = O.resolveIn(`${lib}/`, item.model, lib);
  if (!objPath) return Promise.resolve(null);
  if (cache.has(objPath)) return cache.get(objPath);
  pending++;
  const p = (async () => {
    const m = O.parseObj(await text(objPath));
    if (!m.positions.length) return null;
    const mats = {};
    for (const lib0 of m.mtllibs) {
      const mtlPath = O.resolveIn(O.folderOf(objPath), lib0, lib);
      if (!mtlPath) continue;
      try { Object.assign(mats, Object.fromEntries(Object.entries(O.parseMtl(await text(mtlPath))).map(([k, v]) => [k, { ...v, dir: O.folderOf(mtlPath) }]))); }
      catch (_) { /* a model without its materials is drawn in plain grey */ }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(m.positions, 3));
    if (m.uvs) g.setAttribute("uv", new THREE.BufferAttribute(m.uvs, 2));
    if (m.normals) g.setAttribute("normal", new THREE.BufferAttribute(m.normals, 3)); else g.computeVertexNormals();
    const materials = [];
    m.groups.forEach((gr, i) => { g.addGroup(gr.start, gr.count, i); materials.push(materialOf(THREE, mats[gr.material], lib)); });
    g.computeBoundingBox();
    return { geometry: g, materials };
  })().catch((err) => { console.warn("PadSpan Live Aboard: a furniture model could not be read", key, err); return null; })
    .finally(() => { pending--; });
  cache.set(objPath, p);
  return p;
}

function materialOf(THREE, mtl, lib){
  const c = mtl ? mtl.color : [0.75, 0.75, 0.75];
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(c[0], c[1], c[2]), roughness: mtl ? Math.max(0.25, 1 - Math.min(mtl.shininess, 900) / 1000) : 0.8,
    metalness: 0, side: THREE.DoubleSide, transparent: !!mtl && mtl.opacity < 0.999, opacity: mtl ? mtl.opacity : 1,
  });
  const picture = mtl && mtl.map ? O.resolveIn(mtl.dir, mtl.map, lib) : null;
  if (picture) {
    mat.color.set(1, 1, 1);
    pending++;
    new THREE.TextureLoader().load(urlOf(picture), (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      mat.map = tex;
      mat.needsUpdate = true;
      pending--;
      tell();
    }, undefined, () => { mat.color.setRGB(c[0], c[1], c[2]); pending--; tell(); });
  }
  return mat;
}

/** The matrix that turns a model by the catalog's rotation (nine numbers by rows) and fits the turned model into a
 *  box w wide, h high and d deep, centred on x and z, its bottom at y 0. bb: the model's own bounding box. */
export function fitMatrix(THREE, bb, rotation, S){
  const r = Array.isArray(rotation) && rotation.length === 9 ? rotation : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const R = new THREE.Matrix4().set(r[0], r[1], r[2], 0, r[3], r[4], r[5], 0, r[6], r[7], r[8], 0, 0, 0, 0, 1);
  const turned = new THREE.Box3();
  for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) {
    turned.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(R));
  }
  const size = turned.getSize(new THREE.Vector3());
  const sx = S.w / Math.max(size.x, 1e-6), sy = S.h / Math.max(size.y, 1e-6), sz = S.d / Math.max(size.z, 1e-6);
  const cx = (turned.min.x + turned.max.x) / 2, cz = (turned.min.z + turned.max.z) / 2;
  const T = new THREE.Matrix4().makeTranslation(-cx * sx, -turned.min.y * sy, -cz * sz);
  return T.multiply(new THREE.Matrix4().makeScale(sx, sy, sz)).multiply(R);
}

const paints = new Map();                // "#rrggbb" -> the material that paints a whole model in it
/** The one material that paints a whole model in `colour`, "#rrggbb" (Sweet Home 3D's Color for a piece), shared by
 *  every piece in that colour and never freed; null for any other value. */
export function paintOf(THREE, colour){
  const c = typeof colour === "string" && /^#[0-9a-f]{6}$/i.test(colour) ? colour.toLowerCase() : null;
  if (!c) return null;
  if (!paints.has(c)) {
    paints.set(c, new THREE.MeshStandardMaterial({ color: new THREE.Color(c), roughness: 0.6, metalness: 0, side: THREE.DoubleSide }));
  }
  return paints.get(c);
}

/** Put the model of `key` into `holder` (a piece's part) once it is in, fitted to S, and hide `standIn` then. With
 *  `paint` ("#rrggbb"), one material in that colour draws the whole model in place of its own. The model's geometry
 *  and materials stay shared: the piece's own dispose never frees them. */
export function attach(THREE, holder, standIn, key, S, paint){
  const item = itemOf(key);
  if (!item) return;
  loadModel(THREE, key).then((model) => {
    if (!model || !holder) return;
    const mesh = new THREE.Mesh(model.geometry, paintOf(THREE, paint) || model.materials);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(fitMatrix(THREE, model.geometry.boundingBox, item.rotation, S));
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.userData.sharedModel = true;
    holder.add(mesh);
    if (standIn) standIn.visible = false;
    tell();
  });
}
