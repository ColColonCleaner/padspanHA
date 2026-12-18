// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// Live Aboard's furniture models (Projects T0389 A225): a Sweet Home 3D library's OBJ model and its MTL materials,
// read into plain arrays. No three.js and no page: live_aboard_models.js turns them into meshes, and node runs these
// for real (tests/js/obj_model.mjs).
//
// OBJ: `v x y z`, `vt u v`, `vn x y z`, `f a b c ...` with `v`, `v/vt`, `v//vn` or `v/vt/vn` corners, 1-based or
// negative (counted back from the end) indices, a polygon cut into a fan of triangles, `usemtl` starting a group of
// faces in one material, and `mtllib` naming the material files. Every other statement is left out.
// MTL: `newmtl`, `Kd` (the diffuse colour), `d` or `Tr` (how opaque), `Ns` (how shiny) and `map_Kd` (the picture).

const num = (s) => { const v = parseFloat(s); return Number.isFinite(v) ? v : 0; };

/** An OBJ file's triangles, as flat arrays, one entry per corner: positions (x, y, z), normals (x, y, z, or null
 *  when any face has none) and uvs (u, v, or null when no face has any), with the groups of corners that each
 *  material covers ({material, start, count}) and the material files that it names. */
export function parseObj(text){
  const v = [], vt = [], vn = [];
  const pos = [], nor = [], uv = [];
  const groups = [], mtllibs = [];
  let cur = null, allNormals = true, anyUv = false;
  const at = (list, raw, size) => {
    if (raw === undefined || raw === "") return null;
    let i = parseInt(raw, 10);
    if (!Number.isFinite(i) || i === 0) return null;
    i = i < 0 ? list.length / size + i : i - 1;
    return i >= 0 && i < list.length / size ? i : null;
  };
  const corner = (c) => {
    const [a, b, n] = c.split("/");
    return { p: at(v, a, 3), t: at(vt, b, 2), n: at(vn, n, 3) };
  };
  const startGroup = (material) => {
    if (cur && cur.count === 0) { cur.material = material; return; }
    cur = { material, start: pos.length / 3, count: 0 };
    groups.push(cur);
  };
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === "#") continue;
    const parts = line.split(/\s+/), key = parts[0];
    if (key === "v") v.push(num(parts[1]), num(parts[2]), num(parts[3]));
    else if (key === "vt") vt.push(num(parts[1]), num(parts[2]));
    else if (key === "vn") vn.push(num(parts[1]), num(parts[2]), num(parts[3]));
    else if (key === "usemtl") startGroup(line.slice(6).trim() || null);
    else if (key === "mtllib") { const name = line.slice(6).trim(); if (name) mtllibs.push(name); }
    else if (key === "f") {
      const cs = parts.slice(1).map(corner);
      if (cs.length < 3 || cs.some((c) => c.p === null)) continue;
      if (!cur) startGroup(null);
      for (let k = 1; k + 1 < cs.length; k++) {
        for (const c of [cs[0], cs[k], cs[k + 1]]) {
          pos.push(v[c.p * 3], v[c.p * 3 + 1], v[c.p * 3 + 2]);
          if (c.n === null) { allNormals = false; nor.push(0, 0, 0); } else nor.push(vn[c.n * 3], vn[c.n * 3 + 1], vn[c.n * 3 + 2]);
          if (c.t === null) uv.push(0, 0); else { anyUv = true; uv.push(vt[c.t * 2], vt[c.t * 2 + 1]); }
        }
        cur.count += 3;
      }
    }
  }
  return {
    positions: Float32Array.from(pos),
    normals: allNormals && pos.length ? Float32Array.from(nor) : null,
    uvs: anyUv ? Float32Array.from(uv) : null,
    groups: groups.filter((g) => g.count > 0),
    mtllibs,
  };
}

/** An MTL file's materials by name: {color: [r, g, b], opacity, shininess, map (a picture's file name or null)}. */
export function parseMtl(text){
  const out = {};
  let cur = null;
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line[0] === "#") continue;
    const parts = line.split(/\s+/), key = parts[0];
    if (key === "newmtl") {
      const name = line.slice(6).trim();
      cur = out[name] = { color: [0.8, 0.8, 0.8], opacity: 1, shininess: 0, map: null };
      continue;
    }
    if (!cur) continue;
    if (key === "Kd") cur.color = [clamp01(num(parts[1])), clamp01(num(parts[2])), clamp01(num(parts[3]))];
    else if (key === "d") cur.opacity = clamp01(num(parts[1]));
    else if (key === "Tr") cur.opacity = clamp01(1 - num(parts[1]));
    else if (key === "Ns") cur.shininess = Math.max(0, num(parts[1]));
    else if (key === "map_Kd") cur.map = mapFile(parts.slice(1));
  }
  return out;
}

// A map statement's file name: what follows its options (-s u v w, -o u v w, -bm m, -clamp on, and the others).
const OPTION_ARGS = { "-s": 3, "-o": 3, "-t": 3, "-mm": 2, "-bm": 1, "-boost": 1, "-texres": 1, "-clamp": 1, "-blendu": 1,
                      "-blendv": 1, "-cc": 1, "-imfchan": 1, "-type": 1 };
function mapFile(args){
  let i = 0;
  while (i < args.length && /^-[a-z]/.test(args[i])) {
    const n = OPTION_ARGS[args[i]] ?? 0;
    i += 1;
    // An option's own values: numbers, on or off, or a channel letter.
    for (let k = 0; k < n && i < args.length && /^(-?[\d.]+|on|off|[rgbmlz])$/.test(args[i]); k++) i++;
  }
  const name = args.slice(i).join(" ").trim();
  return name || null;
}

/** A model file's folder in a URL path, with its trailing slash: where its own relative references resolve. */
export function folderOf(path){
  const s = String(path ?? "");
  const i = s.lastIndexOf("/");
  return i >= 0 ? s.slice(0, i + 1) : "";
}

/** A relative reference from a file in `folder` (a URL path with its trailing slash), kept inside the library: null
 *  for an absolute reference, a scheme, a backslash or a path that climbs out of the library's root. */
export function resolveIn(folder, ref, root){
  const r = String(ref ?? "").trim();
  if (!r || r.includes("\\") || r.startsWith("/") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(r)) return null;
  const segs = (String(folder ?? "") + r).split("/");
  const out = [];
  for (const s of segs) {
    if (s === "" || s === ".") continue;
    if (s === "..") { if (!out.length) return null; out.pop(); continue; }
    out.push(s);
  }
  const path = out.join("/");
  const base = String(root ?? "").replace(/\/+$/, "");
  return base && !(path === base || path.startsWith(base + "/")) ? null : path;
}
