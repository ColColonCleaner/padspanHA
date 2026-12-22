// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The recording of an AR walk (views/ar_walk_record.js, T0389): the page's side of the server's walk commands, on a stand-in server.
//
// usage: ar_walk_record.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [WWW] = process.argv.slice(2);
const cases = {}, failures = [];
const check = (name, ok, detail) => { cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };
const R = await import(pathToFileURL(join(WWW, "views", "ar_walk_record.js")).href);
const G = await import(pathToFileURL(join(WWW, "views", "ar_walk_geometry.js")).href);
const near = (a, b, eps = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);

// ── the alignment as two pins ──
{
  const al = G.nudged(G.alignFromPose([2, 1], [0.6, -0.8], [5, 4], 300, 2.8, 0.1), 0.3, -0.2, 7);
  const pins = R.pinsOf(al, G.toHouse);
  const back = G.alignFromPins(pins.p1, pins.q1, pins.p2, pins.q2, pins.z_base, pins.floor_y);
  const pts = [[0, 0.1, 0], [3, 1.5, -2], [-4, 0.1, 6], [1, 2, 1]];
  check("the pins that stand for an alignment give the same alignment, nudge and all", pts.every((p) => near(G.toHouse(back, ...p), G.toHouse(al, ...p), 1e-9)), pts.map((p) => [G.toHouse(back, ...p), G.toHouse(al, ...p)]));
  check("the pins are the span apart, and carry the floor's base and the camera's floor", Math.abs(Math.hypot(pins.q2[0] - pins.q1[0], pins.q2[1] - pins.q1[1]) - R.PIN_SPAN_M) < 1e-9 && pins.z_base === 2.8 && pins.floor_y === 0.1);
}

// ── a stand-in server ──
function server({ failOn = null } = {}) {
  const log = [];
  let t = 1000;
  const callWS = async (m) => {
    log.push(m);
    if (failOn && m.type === failOn) throw new Error(`${m.type} refused`);
    switch (m.type) {
      case "padspan_ha/walk_start": return { walk_id: "ar_1", server_time: 5000 };
      case "padspan_ha/walk_ping": return { server_time: 5000 + log.length * 0.001 };
      case "padspan_ha/walk_clock": return { offset_s: 4000 };
      case "padspan_ha/walk_poses": return { kept: m.poses.length, stats: { readings: 40 * log.length, poses: m.poses.length } };
      case "padspan_ha/walk_pins": return { ok: true };
      case "padspan_ha/walk_preview": return { count: 12, points: [], drift_m: [], flags: { outside: 1, floor_mismatch: 0 }, stats: {} };
      case "padspan_ha/walk_save": return { walk_id: "ar_1", added: 12 };
      case "padspan_ha/walk_cancel": return { ok: true };
      case "padspan_ha/walk_undo": return { removed: 12 };
      default: throw new Error(`unknown ${m.type}`);
    }
  };
  const clock = { t: 10 };
  return { log, callWS, clock, now: () => { clock.t += 0.01; return clock.t; } };
}
const types = (s) => s.log.map((m) => m.type.replace("padspan_ha/", ""));
const pins = R.pinsOf(G.alignFromPose([0, 0], [0, -1], [3, 1.5], 270, 0, 0), G.toHouse);

{
  const s = server(), r = R.createRecorder({ callWS: s.callWS, addresses: ["AA:BB:CC:00:00:01"], deviceId: "phone", now: s.now });
  check("a new recorder is idle", r.state === "idle" && r.walkId === "");
  r.addPose({ t: 1, ax: 0, ay: 1.4, az: 0, ok: true });
  await r.flush(true);
  check("poses before the start are not kept and nothing is sent", types(s).length === 0);
  await r.start();
  check("the start opens the walk with the beacon's addresses and the device, then makes five clock exchanges and sends them", r.state === "recording" && r.walkId === "ar_1" && s.log[0].type === "padspan_ha/walk_start" && s.log[0].addresses[0] === "AA:BB:CC:00:00:01" && s.log[0].device_id === "phone" && types(s).filter((x) => x === "walk_ping").length === 5 && s.log.at(-1).type === "padspan_ha/walk_clock" && s.log.at(-1).exchanges.length === 5, types(s));
  check("each exchange is the phone's send time, the server's time and the phone's receive time", s.log.at(-1).exchanges.every(([a, b, c]) => b > 4999 && c > a && a >= 10), s.log.at(-1).exchanges);
  const before = s.log.length;
  r.addPose({ t: 20.0, ax: 0, ay: 1.4, az: 0, ok: true });
  await r.flush();
  check("a flush before a second has passed sends nothing", s.log.length === before);
  s.clock.t += 2;
  await r.flush();
  check("after a second the kept poses go in one batch, and the server's stats are kept", s.log.at(-1).type === "padspan_ha/walk_poses" && s.log.at(-1).poses.length === 1 && s.log.at(-1).walk_id === "ar_1" && r.stats.poses === 1 && r.sent === 1);
  for (let i = 0; i < 4500; i++) r.addPose({ t: 30 + i * 0.01, ax: i, ay: 1.4, az: 0, ok: true });
  s.clock.t += 2;
  await r.flush();
  const batches = s.log.filter((m) => m.type === "padspan_ha/walk_poses");
  check("a batch is at most 4000 poses, the rest waits for the next", batches.at(-1).poses.length === R.MAX_BATCH);
  await r.stop(pins);
  const tail = types(s).slice(-9);
  check("the stop sends what is left, the clock again, the pins, and asks for the preview", tail.join() === "walk_poses,walk_ping,walk_ping,walk_ping,walk_ping,walk_ping,walk_clock,walk_pins,walk_preview" && s.log.filter((m) => m.type === "padspan_ha/walk_poses").reduce((n, m) => n + m.poses.length, 0) === 4501, tail);
  check("the pins that go are the alignment's", s.log.at(-2).q1[0] === pins.q1[0] && s.log.at(-2).z_base === 0 && s.log.at(-1).walk_id === "ar_1");
  check("then it is in review, with the preview", r.state === "review" && r.preview.count === 12 && r.preview.flags.outside === 1);
  await r.save();
  check("the save stores the walk and says how many points", r.state === "saved" && r.saved.added === 12 && s.log.at(-1).type === "padspan_ha/walk_save");
  await r.undo();
  check("the undo takes the walk out again and goes back to idle", r.state === "idle" && r.undone === 12 && s.log.at(-1).type === "padspan_ha/walk_undo");
}
{
  const s = server(), r = R.createRecorder({ callWS: s.callWS, addresses: ["A"], now: s.now });
  await r.start(); await r.stop(pins);
  await r.discard();
  check("a discard closes the walk on the server and goes back to idle", r.state === "idle" && r.preview === null && s.log.at(-1).type === "padspan_ha/walk_cancel" && s.log.at(-1).walk_id === "ar_1");
}
{
  const s = server({ failOn: "padspan_ha/walk_start" }), r = R.createRecorder({ callWS: s.callWS, addresses: ["A"], now: s.now });
  await r.start();
  check("a start that the server refuses is an error with its words, and nothing is recorded", r.state === "error" && /walk_start refused/.test(r.error));
  r.addPose({ t: 1, ax: 0, ay: 0, az: 0, ok: true });
  await r.flush(true);
  check("poses after the error are not sent", s.log.length === 1);
}
{
  const s = server({ failOn: "padspan_ha/walk_poses" }), r = R.createRecorder({ callWS: s.callWS, addresses: ["A"], now: s.now });
  await r.start();
  r.addPose({ t: 1, ax: 0, ay: 0, az: 0, ok: true });
  s.clock.t += 2;
  await r.flush();
  check("a batch that the server refuses is an error, and the stop does not go on", r.state === "error" && (await r.stop(pins)).state === "error" && !types(s).includes("walk_pins"));
}
{
  const s = server({ failOn: "padspan_ha/walk_preview" }), r = R.createRecorder({ callWS: s.callWS, addresses: ["A"], now: s.now });
  await r.start();
  await r.stop(pins);
  check("a preview that the server refuses is an error with the server's words", r.state === "error" && /walk_preview refused/.test(r.error));
  await r.discard();
  check("a discard after an error still closes the walk and goes idle", r.state === "idle" && s.log.at(-1).type === "padspan_ha/walk_cancel");
  const s2 = server({ failOn: "padspan_ha/walk_cancel" }), r2 = R.createRecorder({ callWS: s2.callWS, addresses: ["A"], now: s2.now });
  await r2.start(); await r2.discard();
  check("a discard whose cancel fails is still idle", r2.state === "idle");
  const idle = R.createRecorder({ callWS: s.callWS, addresses: ["A"], now: s.now });
  check("stop, save and undo on an idle recorder do nothing", (await idle.stop(pins)).state === "idle" && (await idle.save()).state === "idle" && (await idle.undo()).state === "idle");
}

console.log(JSON.stringify({ cases, failures }));
