// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html

// The recording of an AR walk (T0389): the page's side of the server's walk commands (ws_walk.py). While a walk is recorded
// the camera's poses go to the server in batches, with the phone's clock against the server's, and the receivers' readings of the
// walking beacon arrive there by themselves (the Bluetooth recorder). When the person stops, the alignment goes as two pins, the
// server shows what a save would store, and the person saves it, discards it, or undoes a save. No DOM here: callWS is given, so
// node runs it on a stand-in server.

export const FLUSH_MS = 1000;           // the poses go this often
export const MAX_BATCH = 4000;          // the server takes 5000 poses at most in one command
export const CLOCK_ROUNDS = 5;          // the exchanges that fix the offset of the two clocks
export const PIN_SPAN_M = 1.5;          // the two pins that stand for the alignment are this far apart

/** An alignment (the page's, from ar_walk_geometry.js) as the two pins that the server takes. p are the camera's [x, z], q the
 *  plan's [x, y]: the camera's origin and a point PIN_SPAN_M along its x, each with the house's place for it. */
export function pinsOf(al, toHouse) {
  const a = toHouse(al, 0, al.floorY, 0), b = toHouse(al, PIN_SPAN_M, al.floorY, 0);
  return { p1: [0, 0], q1: [a[0], a[1]], p2: [PIN_SPAN_M, 0], q2: [b[0], b[1]], z_base: al.zBase, floor_y: al.floorY };
}

/** callWS(message) → Promise of the result. now() is the phone's clock in seconds, the one that the poses' times are on. */
export function createRecorder({ callWS, addresses, deviceId = "", now }) {
  let walkId = "", buffer = [], lastFlush = 0, sent = 0;
  const r = {
    state: "idle",            // idle | recording | review | saved | error
    stats: null, preview: null, saved: null, error: "",
    get walkId() { return walkId; },
  };
  const fail = (e) => { r.state = "error"; r.error = String((e && e.message) || (e && e.code) || e); return r; };

  /** One round of exchanges: five times the phone's clock, the server's clock, the phone's clock again. */
  async function clock() {
    const exchanges = [];
    for (let i = 0; i < CLOCK_ROUNDS; i++) {
      const send = now();
      const res = await callWS({ type: "padspan_ha/walk_ping" });
      exchanges.push([send, res.server_time, now()]);
    }
    return callWS({ type: "padspan_ha/walk_clock", walk_id: walkId, exchanges });
  }

  r.start = async () => {
    try {
      const res = await callWS({ type: "padspan_ha/walk_start", addresses, device_id: deviceId });
      walkId = res.walk_id;
      buffer = []; sent = 0; lastFlush = now();
      await clock();
      r.state = "recording";
      return r;
    } catch (e) { return fail(e); }
  };

  /** A pose of the camera in the camera's frame: {t, ax, ay, az, ok}. Kept for the next batch. */
  r.addPose = (p) => { if (r.state === "recording") buffer.push(p); };

  /** Send the kept poses. The page calls it each frame with the time of the frame: it sends only when FLUSH_MS has passed. */
  r.flush = async (force = false) => {
    if (r.state !== "recording" || !buffer.length) return r;
    if (!force && (now() - lastFlush) * 1000 < FLUSH_MS) return r;
    lastFlush = now();
    const batch = buffer.splice(0, MAX_BATCH);
    try {
      const res = await callWS({ type: "padspan_ha/walk_poses", walk_id: walkId, poses: batch });
      sent += res.kept;
      r.stats = res.stats;
    } catch (e) { return fail(e); }
    return r;
  };

  /** Stop: the last poses, the clock once more, the alignment as pins, and the server's preview of what a save would store. */
  r.stop = async (pins, latencyS = 0) => {
    if (r.state !== "recording") return r;
    try {
      while (buffer.length) await r.flush(true);
      if (r.state === "error") return r;
      await clock();
      await callWS({ type: "padspan_ha/walk_pins", walk_id: walkId, ...pins });
      r.preview = await callWS({ type: "padspan_ha/walk_preview", walk_id: walkId, latency_s: latencyS });
      r.state = "review";
    } catch (e) { return fail(e); }
    return r;
  };

  r.save = async (latencyS = 0) => {
    if (r.state !== "review") return r;
    try {
      r.saved = await callWS({ type: "padspan_ha/walk_save", walk_id: walkId, latency_s: latencyS });
      r.state = "saved";
    } catch (e) { return fail(e); }
    return r;
  };

  r.discard = async () => {
    const id = walkId;
    r.state = "idle"; r.preview = null; buffer = [];
    if (id) { try { await callWS({ type: "padspan_ha/walk_cancel", walk_id: id }); } catch (_e) { /* the walk is closed or gone */ } }
    walkId = "";
    return r;
  };

  r.undo = async () => {
    if (r.state !== "saved") return r;
    try {
      const res = await callWS({ type: "padspan_ha/walk_undo", walk_id: walkId });
      r.saved = null; r.state = "idle"; r.undone = res.removed;
    } catch (e) { return fail(e); }
    return r;
  };

  Object.defineProperty(r, "sent", { get: () => sent });
  return r;
}
