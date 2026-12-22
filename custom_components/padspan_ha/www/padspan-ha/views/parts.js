// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// A page as a set of parts, each drawn again on its own (Projects T0389 Plan step 6).
//
// A page that the poll draws once registers its parts here. At each poll, livePage's update draws again each part
// whose data changed, from the current data, unless something holds it back:
//   - the page is gone (its root left the document);
//   - a press is held in the page (a pointer down, for 10 s at most), or the page's own hold() says so, such as a
//     drag or an open question: then no part is drawn again;
//   - a select or a text field inside a part has the focus: then that part alone stays as it is, because a redraw
//     would close the list or take the caret. A focused checkbox or button holds nothing back.
// A part with a sig() is drawn again only when that string changed since its last draw. A control that changes a
// part calls that part's draw itself. Calibration → Beacon Tune was the first page on this pattern (T0389 A151).

/** True when a select or a text field inside `part` has the focus (in the part's own root, a shadow root too). */
export function typingIn(part) {
  if (!part || typeof part.contains !== "function") return false;
  const root = typeof part.getRootNode === "function" ? part.getRootNode() : null;
  const ae = root && root.activeElement;
  if (!ae || !part.contains(ae)) return false;
  const tag = ae.tagName || "";
  return tag === "SELECT" || tag === "TEXTAREA"
    || (tag === "INPUT" && !/^(checkbox|radio|button|submit|range)$/i.test(ae.type || ""));
}

/** A press held inside `root`: held() is true from a pointer down until its pointer up or cancel, and for `capMs` at
 *  most, so a press released outside the page never holds it for good. */
export function pressGuard(root, { capMs = 10000, now = () => Date.now() } = {}) {
  let at = 0;
  if (root && typeof root.addEventListener === "function") {
    root.addEventListener("pointerdown", () => { at = now(); });
    root.addEventListener("pointerup", () => { at = 0; });
    root.addEventListener("pointercancel", () => { at = 0; });
  }
  return { held: () => !!at && now() - at < capMs };
}

/** The update for a page of parts. `root`: the page's own node. `parts`: [{ node, draw, sig?, name? }], where `node`
 *  is the part's node or a function that returns it. `hold`: a function
 *  that holds every part back while it returns true. `before`: run first at each update, while the page shows, to
 *  read the current data. `after`: run last, whatever was held back (text-only marks that never move a control).
 *  Returns update(), which returns the names of the parts it drew (a part's `name`, or its index). */
export function livePage({ root, parts = [], hold = () => false, before = null, after = null, press = null }) {
  const guard = press || pressGuard(root);
  const drawn = parts.map(p => (typeof p.sig === "function" ? p.sig() : undefined));
  return function update() {
    if (!root || !root.isConnected) return null;
    if (before) before();
    const out = [];
    if (!hold() && !guard.held()) {
      parts.forEach((p, i) => {
        // A node may be given as a function, read at each update: a page can name a part built after its register.
        if (typingIn(typeof p.node === "function" ? p.node() : p.node)) return;
        if (typeof p.sig === "function") {
          const s = p.sig();
          if (s === drawn[i]) return;
          drawn[i] = s;
        }
        p.draw();
        out.push(p.name || i);
      });
    }
    if (after) after();
    return out;
  };
}

/** A part that draws itself again in place: `node` is build()'s newest node, and redraw() builds it again and puts
 *  the new node where the old one stands in its parent. A control that changes only this part calls redraw() in
 *  place of the page's full draw (ctx.actions.renderRooms). A node not yet in a parent is only replaced in `node`. */
export function part(build) {
  let node = build();
  return {
    get node() { return node; },
    redraw() {
      const next = build();
      const parent = node && node.parentNode;
      if (parent && typeof parent.replaceChild === "function") parent.replaceChild(next, node);
      node = next;
      return next;
    },
  };
}

/** Register a page's update with the panel's poll (panel.js _pollTick calls state._liveParts.update while `view`
 *  shows). */
export function registerLive(ctx, view, update) {
  ctx.state._liveParts = { view, update };
  return update;
}
