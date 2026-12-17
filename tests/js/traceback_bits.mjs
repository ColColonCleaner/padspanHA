// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// Two Traceback fixes, RUN on the real views/traceback.js through tests/js/traceback_harness.mjs: a custom range typed
// the wrong way round is swapped before it loads, never a negative range that reads "No data in range"; and a house
// with no floor plan still reaches Insights and Busy Times (T0389).
//
// usage: traceback_bits.mjs
// prints one JSON line: { cases: {name: result}, failures: [...] }

const H = await import("./traceback_harness.mjs");

const cases = {}, failures = [];
const check = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  cases[name] = ok ? "ok" : `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`;
  if (!ok) failures.push(name);
};
const settle = async () => { for (let i = 0; i < 6; i++) { await H.flush(); await new Promise((r) => globalThis._realSetTimeout(r, 5)); } };
const all = (n, acc = []) => { for (const c of n.children || []) { acc.push(c); all(c, acc); } return acc; };
const answers = (t) => t === "padspan_ha/traceback_get" ? { frames: [{ ts: 1000, o: [] }], range: { start: 1000, end: 1010, count: 1 } }
  : t === "padspan_ha/traceback_objects" ? { objects: [] } : { days: [], dwell: {}, entries: {}, occupancy: {}, objects: {} };

try {
  {
    const { ctx, calls } = H.makeCtx({ wsCall: answers });
    const outer = H.TB.render(ctx);
    await settle();
    const inputs = all(outer).filter((n) => n.localName === "input" && (n.type || n.getAttribute("type")) === "datetime-local");
    const load = all(outer).find((n) => n.localName === "button" && n.textContent === "Load");
    check("range: Playback offers a custom range with Load", [inputs.length, !!load], [2, true]);
    if (inputs.length === 2 && load) {
      inputs[0].value = "2026-12-02T10:00";
      inputs[1].value = "2026-12-01T10:00";
      calls.length = 0;
      load.click();
      await settle();
      const tb = ctx.state._traceback;
      const want = [new Date("2026-12-01T10:00").getTime() / 1000, new Date("2026-12-02T10:00").getTime() / 1000];
      const asked = calls.filter((c) => c.type === "padspan_ha/traceback_get").map((c) => c.data);
      check("range: a range typed backwards is swapped before it loads", [tb.startTs, tb.endTs, tb.rangePreset], [want[0], want[1], 86400]);
      check("range: the load asks for the swapped range", asked.length > 0 && asked[asked.length - 1].start_ts <= asked[asked.length - 1].end_ts, true);
    }
  }
  {
    const { ctx } = H.makeCtx({ wsCall: answers, state: { maps: { list: [] }, _mapsLoaded: true } });
    const outer = H.TB.render(ctx);
    await settle();
    const words = (outer.textContent || "");
    const modes = all(outer).filter((n) => n.dataset && (n.dataset.mode === "insights" || n.dataset.mode === "busytimes")).map((n) => n.dataset.mode);
    check("no plan: Traceback says why and still offers Insights and Busy Times",
      [/Insights and Busy Times work without one/.test(words), modes], [true, ["insights", "busytimes"]]);
  }
  // Full house activity: PadSpan Pro's or the add-on's (timetravel). Without either, no switch, and a stored "on" with
  // its devices does nothing: Home Assistant's history is never read.
  {
    const house = async (settings) => {
      const { ctx, calls } = H.makeCtx({ wsCall: answers, state: { settings }, states: { "light.kitchen": { state: "on", attributes: {} } } });
      let outer = H.TB.render(ctx);
      await settle();
      const shown = all(outer).some((n) => String(n.textContent || "").startsWith("🏠 Full house activity"));
      ctx.state._traceback.house.on = true;
      ctx.state._traceback.house.devices = true;
      calls.length = 0;
      outer = H.TB.render(ctx);
      await settle();
      return [shown, calls.some((c) => c.type === "history/history_during_period")];
    };
    check("house: Pro has the switch, and a stored on reads the history", await house({ tier: "pro" }), [true, true]);
    check("house: the Full house activity add-on alone has it", await house({ tier: "free", addons_licensed: ["timetravel"] }), [true, true]);
    check("house: without either, no switch and a stored on does nothing", await house({ tier: "free" }), [false, false]);
  }
} catch (e) {
  failures.push(String(e && e.stack || e));
}

console.log(JSON.stringify({ cases, failures }));
