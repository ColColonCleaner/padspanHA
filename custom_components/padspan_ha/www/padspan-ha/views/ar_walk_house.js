// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The house for the AR walk (T0389 A324): the 3D house as Live Aboard draws it, taken out as plain triangles once, so that the
// AR page can draw it over the camera with its own few lines of WebGL. Live Aboard's view builds the house from the model and
// the 3D file (walls with their openings, floors, stairs, furniture). This module attaches a slot of that view to a stage that
// is off the screen, waits until the house stops growing (the 3D file arrives after the first draw), asks the slot for its
// triangles (live_aboard.js `triangles`), and gives the slot back, so no second GL context stays open when the AR starts.

const MEMORY = () => { const m = new Map(); return { get: (k) => (m.has(k) ? m.get(k) : null), set: (k, v) => { m.set(k, String(v)); } }; };
const SLOT = "ar-walk";

/** The inputs of the view that a screen of the panel would give, as little as it needs to draw the house and nothing else: no
 *  devices, no weather, no people, no editing. */
export function viewInputs(model, load) {
  const api = { toast() {}, toggle() {}, openRoom() {}, openFloor() {}, openControls() {}, openActivity() {}, controlsFor: () => null, lightsByEid: {}, hass: null };
  return {
    model, floors: (model && model.floors) || [], lightsByEid: {}, hidden: new Set(), topFloorIds: null, quality: "low",
    telemetry() {}, onTouch() {}, states: {}, config: {}, bearing: 0, saveNorth: null, useApi: () => api, haStartedMs: 0,
    load: typeof load === "function" ? load : null, edit: null, furnish: null, mapOnly: false, kiosk: false, floorSteps: null, prefs: MEMORY(),
    setTopFloor() {}, people: null, tags: null, settings3d: { atlas_3d_enabled: true }, admin: false, saveSetting: async () => true, goTo() {},
  };
}

/** env: {win, model, load() → Promise of house3d_get's answer, LA? (the module, for a test), pollMs, stable, timeoutMs, sleep?}.
 *  Resolves {ok: true, pos, col, triangles, box} or {ok: false, error}. The slot and its stage are gone when it resolves. */
export async function prepareHouse(env) {
  const pollMs = env.pollMs || 500, need = env.stable || 3, timeoutMs = env.timeoutMs || 40000;
  const sleep = env.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  let LA = env.LA;
  try { if (!LA) LA = await import(`./live_aboard.js${new URL(import.meta.url).search}`); } catch (e) { return { ok: false, error: `live_aboard: ${(e && e.message) || e}` }; }
  if (!LA || typeof LA.liveAboardSlot !== "function") return { ok: false, error: "no_live_aboard" };
  const doc = env.win.document;
  const host = doc.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;width:900px;height:600px;overflow:hidden;pointer-events:none";
  const stage = doc.createElement("div");
  host.appendChild(stage);
  doc.body.appendChild(host);
  try {
    const slot = LA.liveAboardSlot(SLOT);
    if (slot.attach(stage, viewInputs(env.model, env.load)) === false || slot.failed) return { ok: false, error: `view_failed: ${slot.failed || "attach"}` };
    // The house grows while the 3D file arrives, so it counts as made when its size has held for `need` polls.
    let last = -1, held = 0, got = null;
    for (let t = 0; t <= timeoutMs; t += pollMs) {
      await sleep(pollMs);
      if (slot.failed) return { ok: false, error: `view_failed: ${slot.failed}` };
      const tri = slot.triangles();
      if (!tri || !tri.triangles) { held = 0; continue; }
      got = tri;
      held = tri.triangles === last ? held + 1 : 0;
      last = tri.triangles;
      if (held >= need) return { ok: true, pos: tri.pos, col: tri.col, triangles: tri.triangles, box: tri.box };
    }
    return got ? { ok: true, partial: true, pos: got.pos, col: got.col, triangles: got.triangles, box: got.box } : { ok: false, error: "timeout" };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  } finally {
    try { LA.releaseLiveAboardSlot(SLOT); } catch (_e) { /* freed already */ }
    host.remove();
  }
}
