// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// Each device's own strength at 1m (tx_strength.py, ws_tx_strength.py), in ESPresense's order: the device's own value,
// an iBeacon's advertised one, its type's amount, its TX Power Level, the house's. Two parts for any page (T0389):
//   strengthRow(ctx, key, { pinned })   a device's own value: set, clear, and for a pinned device worked out from its
//                                       pin and shown, kept only when the owner presses Set
//   typeTable(ctx)                      each type's amount against the house's strength, editable, with its default
// The values come from padspan_ha/tx_strength_get once a page load and after each change (ctx.state._txStrength).

const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);

const TYPE_NAMES = {
  apple: () => t("Apple devices"), tile: () => t("Tile"), itag: () => t("iTag"), nut: () => t("Nut"),
  flora: () => t("Mi Flora"), exposure: () => t("Exposure notification"),
};

/** The values, fetched once per page load; onChange runs when they arrive or change. */
export async function load(ctx) {
  if (!ctx.state._txStrength) ctx.state._txStrength = await ctx.actions.wsCall("padspan_ha/tx_strength_get", {});
  return ctx.state._txStrength;
}

function mk(tag, attrs = {}, kids = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "style") n.style.cssText = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v);
  }
  for (const c of kids) n.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  return n;
}

function btn(label, onClick) {
  const b = mk("button", { type: "button", class: "btn inline", style: "font-size:10px;padding:1px 6px" }, [label]);
  b.addEventListener("click", (ev) => { ev.stopPropagation(); onClick(b); });
  return b;
}

/** A device's own strength at 1m: what it uses now, and Set / Clear, and From its pin for a pinned device. */
export function strengthRow(ctx, key, { pinned = false } = {}) {
  const row = mk("div", { "data-tx-strength": key, class: "muted", style: "display:flex;flex-wrap:wrap;gap:4px;align-items:center;font-size:10px;padding-left:16px" });
  const said = mk("span");
  const input = mk("input", { type: "number", step: "1", min: "-100", max: "-20", placeholder: "dBm",
                              "aria-label": t("Strength at 1m in dBm"), style: "width:58px;font-size:10px" });
  const note = mk("span");
  // A page that draws this row again at each update (Beacon Tune follows every poll) gets back what the box held:
  // a value worked out or typed and not yet kept (ctx.state._txPending), else the device's kept value.
  const pending = (ctx.state._txPending = ctx.state._txPending || {});
  input.addEventListener("input", () => { pending[key] = { value: input.value, note: "" }; });
  const paint = (st) => {
    const own = st && st.devices ? st.devices[key] : undefined;
    const kept = own !== undefined && own !== null;
    said.textContent = kept
      ? t("Strength at 1m: {v} dBm, set for this device", { v: own })
      : t("Strength at 1m: from its advert, its type or the house");
    clear.hidden = !kept;
    if (pending[key]) { input.value = pending[key].value; note.textContent = pending[key].note; }
    else input.value = kept ? String(own) : "";
  };
  const send = async (value) => {
    try {
      ctx.state._txStrength = await ctx.actions.wsCall("padspan_ha/tx_strength_device_set", { key, rssi_1m: value });
      delete pending[key];
      note.textContent = "";
      paint(ctx.state._txStrength);
    } catch (err) {
      note.textContent = t("That didn't work: {why}", { why: ctx.helpers && ctx.helpers.errorText ? ctx.helpers.errorText(err) : String(err) });
    }
  };
  const set = btn(t("Set"), () => {
    const v = Number(input.value);
    if (input.value === "" || !Number.isFinite(v) || v < -100 || v > -20) { note.textContent = t("A strength at 1m is between -100 and -20 dBm."); return; }
    send(v);
  });
  const clear = btn(t("Clear"), () => send(null));
  row.append(said, input, set, clear);
  if (pinned) {
    row.appendChild(btn(t("From its pin"), async () => {
      try {
        const r = await ctx.actions.wsCall("padspan_ha/tx_strength_from_pin", { key });
        if (r && r.rssi_1m !== null && r.rssi_1m !== undefined) {
          input.value = String(r.rssi_1m);
          note.textContent = t("Worked out from what its receivers hear at its pin: press Set to keep it.");
          pending[key] = { value: input.value, note: note.textContent };
        } else {
          note.textContent = t("Too few receivers hear it on its floor to work it out.");
        }
      } catch (err) {
        note.textContent = t("That didn't work: {why}", { why: String(err) });
      }
    }));
  }
  row.appendChild(note);
  paint(ctx.state._txStrength);
  if (!ctx.state._txStrength) load(ctx).then(paint).catch(() => {});
  return row;
}

/** Each type's amount against the house's strength: its default (ESPresense's), the owner's, Set and Reset. */
export function typeTable(ctx) {
  const box = mk("div", { "data-tx-types": "" });
  const paint = (st) => {
    box.replaceChildren();
    if (!st || !st.types) return;
    for (const type of Object.keys(TYPE_NAMES)) {
      const now = st.types[type], dflt = (st.type_defaults || {})[type], own = (st.types_set || []).includes(type);
      const input = mk("input", { type: "number", step: "1", min: "-30", max: "30",
                                  "aria-label": t("{type}: dB against the house's strength", { type: TYPE_NAMES[type]() }), style: "width:58px" });
      input.value = String(now);
      const send = async (value) => {
        ctx.state._txStrength = await ctx.actions.wsCall("padspan_ha/tx_strength_type_set", { device_type: type, amount_db: value });
        paint(ctx.state._txStrength);
      };
      const kids = [mk("span", { style: "min-width:150px" }, [TYPE_NAMES[type]()]), input,
                    btn(t("Set"), () => { const v = Number(input.value); if (Number.isFinite(v) && Math.abs(v) <= 30) send(v); }),
                    mk("span", { class: "muted", style: "font-size:11px" },
                       [own ? t("set; default {d} dB", { d: dflt }) : t("default")])];
      if (own) kids.push(btn(t("Reset"), () => send(null)));
      box.appendChild(mk("div", { "data-tx-type": type, style: "display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:3px 0" }, kids));
    }
  };
  paint(ctx.state._txStrength);
  if (!ctx.state._txStrength) load(ctx).then(paint).catch(() => {});
  return box;
}
