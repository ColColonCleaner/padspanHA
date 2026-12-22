// The map beside its list when the panel is wide enough, stacked otherwise.
// A page that shows a map and a list of things on it passes the map's
// elements and the list's elements. Below SIDE_BY_SIDE_MIN_PX of panel width
// the two columns stack, map first, as the page drew them before. At or above
// it they sit side by side, and the map column stays in view while the list
// scrolls. The rule is a CSS container query on the panel's own width, so the
// Home Assistant sidebar's width does not move the break point.

export const SIDE_BY_SIDE_MIN_PX = 1000;

const CSS =
  `.ps-sbs{container-type:inline-size}` +
  `.ps-sbs-in{display:flex;flex-direction:column;gap:10px}` +
  `.ps-sbs-map,.ps-sbs-list{display:flex;flex-direction:column;gap:10px;min-width:0}` +
  `@container (min-width:${SIDE_BY_SIDE_MIN_PX}px){` +
  `.ps-sbs-in{flex-direction:row;align-items:flex-start;gap:12px}` +
  `.ps-sbs-map{flex:3 1 0;position:sticky;top:8px}` +
  `.ps-sbs-list{flex:2 1 0}}`;

export function sideBySide(mapEls, listEls) {
  const root = document.createElement("div");
  root.className = "ps-sbs";
  const style = document.createElement("style");
  style.textContent = CSS;
  root.appendChild(style);
  const inner = document.createElement("div");
  inner.className = "ps-sbs-in";
  const col = (cls, els) => {
    const c = document.createElement("div");
    c.className = cls;
    for (const e of els || []) if (e) c.appendChild(e);
    return c;
  };
  inner.appendChild(col("ps-sbs-map", mapEls));
  inner.appendChild(col("ps-sbs-list", listEls));
  root.appendChild(inner);
  return root;
}
