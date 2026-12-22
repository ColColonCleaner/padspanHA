// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// A pinned beacon's height above its floor, for any page (T0389): Calibration → Beacon Tune's row and the device dialog
// draw the same part. padspan_ha/fabric_beacon_height_set keeps it in the fabric (beacon_heights_m). The server reads it
// for the beacon's own solve and its automatic calibration points; without one, a beacon counts at the assumed height
// of a carried device. Only a pinned beacon has one: the server refuses any other.
//   heightRow(ctx, key)   the beacon's height now, a box, Set and Clear

const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);

function mk(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "style") n.style.cssText = v; else n.setAttribute(k, v);
  }
  for (const c of kids) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  return n;
}

function btn(label, onClick) {
  const b = mk("button", { type: "button", class: "btn inline", style: "font-size:10px;padding:1px 6px" }, [label]);
  b.addEventListener("click", (ev) => { ev.stopPropagation(); onClick(); });
  return b;
}

/** The beacon's stored height above its floor, or null. */
function heightOf(ctx, key) {
  const pin = ((ctx.state.model && ctx.state.model.beacon_positions_m) || {})[key];
  return pin && typeof pin.z_m === "number" && Number.isFinite(pin.z_m) ? pin.z_m : null;
}

/** A pinned beacon's height: what it is now, a box (metres), Set and Clear. A page that draws this row again at each
 *  update gets back a value typed and not yet kept (ctx.state._heightPending). */
export function heightRow(ctx, key) {
  const row = mk("div", { "data-pin-height": key, class: "muted", style: "display:flex;flex-wrap:wrap;gap:4px;align-items:center;font-size:10px;padding-left:16px" });
  const said = mk("span");
  const input = mk("input", { type: "number", step: "0.05", min: "0", max: "10", placeholder: "m",
                              "aria-label": t("Height above its floor in metres"), style: "width:58px;font-size:10px" });
  const note = mk("span");
  const pending = (ctx.state._heightPending = ctx.state._heightPending || {});
  input.addEventListener("input", () => { pending[key] = input.value; });
  const clear = btn(t("Clear"), () => send(null));
  const paint = () => {
    const z = heightOf(ctx, key);
    said.textContent = z !== null
      ? t("Height above its floor: {z} m", { z: z })
      : t("Height above its floor: not set, so it counts as a carried device");
    clear.hidden = z === null;
    input.value = pending[key] !== undefined ? pending[key] : (z !== null ? String(z) : "");
  };
  const send = async (z) => {
    try {
      const r = await ctx.actions.wsCall("padspan_ha/fabric_beacon_height_set", { key, z_m: z });
      const kept = r && r.heights ? r.heights[key] : z;
      const pins = (ctx.state.model = ctx.state.model || {}).beacon_positions_m = (ctx.state.model.beacon_positions_m || {});
      if (pins[key]) pins[key] = { ...pins[key], z_m: kept === undefined ? null : kept };
      delete pending[key];
      note.textContent = "";
      paint();
    } catch (err) {
      note.textContent = t("That didn't work: {why}", { why: ctx.helpers && ctx.helpers.errorText ? ctx.helpers.errorText(err) : String(err) });
    }
  };
  const set = btn(t("Set"), () => {
    const v = Number(input.value);
    if (input.value === "" || !Number.isFinite(v) || v < 0 || v > 10) { note.textContent = t("A height is between 0 and 10 m."); return; }
    send(Math.round(v * 100) / 100);
  });
  row.append(said, input, set, clear, note);
  paint();
  return row;
}
