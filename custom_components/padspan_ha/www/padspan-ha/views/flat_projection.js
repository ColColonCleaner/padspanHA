// Top-down projection for the Calibration maps in 2D Map Mode
// (settings.overview_2d_mode). Each Calibration map draws every point through
// iso(wx, wy, wz) and turns each click back through invIso(sx, sy, z). This
// module gives a flat pair with the same signatures, so the drawing and the
// click code stay unchanged. The floor level wz does not move a point: one
// floor shows at a time, so flatFocusPositions() offers single floors only.

// Scale and offset that fit every placed map inside a W x H view, with pad
// pixels on each side. mapXforms maps an id to { mapPt(cx, cy) -> [wx, wy] },
// as calibration.js builds it from stack_transform.js.
export function flatFit(mapXforms, W, H, pad = 30) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const xf of Object.values(mapXforms || {})) {
    if (!xf || typeof xf.mapPt !== "function") continue;
    for (const [cx, cy] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const [wx, wy] = xf.mapPt(cx, cy);
      if (!isFinite(wx) || !isFinite(wy)) continue;
      x0 = Math.min(x0, wx); y0 = Math.min(y0, wy);
      x1 = Math.max(x1, wx); y1 = Math.max(y1, wy);
    }
  }
  if (!isFinite(x0) || x1 - x0 <= 0 || y1 - y0 <= 0) { x0 = 0; y0 = 0; x1 = 1; y1 = 1; }
  const s = Math.min((W - 2 * pad) / (x1 - x0), (H - 2 * pad) / (y1 - y0));
  return { s, x: (W - (x1 - x0) * s) / 2 - x0 * s, y: pad - y0 * s };
}

// iso and invIso for a fit from flatFit(). The fit object is read at each
// call, so a caller can fill it after the functions exist.
export function flatProjection(fit) {
  return {
    iso: (wx, wy) => [fit.x + wx * fit.s, fit.y + wy * fit.s],
    invIso: (sx, sy) => [(sx - fit.x) / fit.s, (sy - fit.y) / fit.s],
  };
}

// The floor focus slider's positions in 2D: one per floor level, no
// "All floors" and no floor pairs, because flat floors would overlap.
export function flatFocusPositions(sortedLevels) {
  return sortedLevels && sortedLevels.length ? [...sortedLevels] : [null];
}
