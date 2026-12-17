// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// Live times for PadSpan's whole UI (T0389): one age format, and ages that count up between redraws.
//
// A view drew each age once, from the snapshot's age_s, so "7s" stayed "7s" until the next redraw, and each view
// had its own formatter ("7s", "7 s ago", "7m 60s"). Here an age is drawn as an element that holds its moment
// (data-since, in ms on the browser's clock), and one timer for each shadow root rewrites every such element once a
// second. The moment is the snapshot's arrival time (panel.js sets snapshot._receivedAt) minus age_s, so a clock
// difference between Home Assistant and the browser never shows.
// docs-checked: the only attributes read here are this module's own, data-since and data-age-tpl.

const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);

/** One age, in seconds, as PadSpan's UI writes it: "0s", "7s", "2m 41s", "3h 5m", "2d 4h". "—" when unknown.
 *  Under a second is "0s", never words: callers put " ago" after the age, and "just now ago" read wrong (T0389). */
export function formatAge(sec) {
  const v = Number(sec);
  if (!Number.isFinite(v)) return "—";
  const s = Math.max(0, Math.floor(v));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ${m % 60}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

/** The moment, in ms on the browser's clock, of something `ageS` old in the current snapshot. null when unknown. */
export function momentOf(ctx, ageS) {
  const v = Number(ageS);
  if (ageS === null || ageS === undefined || !Number.isFinite(v)) return null;
  const snap = ctx && ctx.state && ctx.state.live && ctx.state.live.snapshot;
  const at = snap && Number.isFinite(snap._receivedAt) ? snap._receivedAt : Date.now();
  return at - v * 1000;
}

/** The text for an element: its template with {age} filled, or the age alone. */
function textFor(since, tpl, now) {
  const age = formatAge((now - since) / 1000);
  return tpl ? tpl.replace("{age}", age) : age;
}

/**
 * An age that counts up: a span with data-since (the moment, ms) and, when given, data-age-tpl (a translated
 * template that holds "{age}", such as the translated "Listening… {age}"). `since` is a moment in ms, or null for "—".
 */
export function liveAge(since, tpl = "", doc = globalThis.document) {
  const n = doc.createElement("span");
  if (since === null || since === undefined || !Number.isFinite(Number(since))) {
    n.textContent = tpl ? tpl.replace("{age}", "—") : "—";
    return n;
  }
  n.setAttribute("data-since", String(Math.round(Number(since))));
  if (tpl) n.setAttribute("data-age-tpl", tpl);
  n.textContent = textFor(Number(since), tpl, Date.now());
  return n;
}

/** An age from a snapshot's age_s: liveAge(momentOf(ctx, ageS)). */
export function liveAgeOf(ctx, ageS, tpl = "") {
  return liveAge(momentOf(ctx, ageS), tpl);
}

/** Rewrite every live age under `root` for the time `now`. Only a changed text is written. Returns how many changed. */
export function tick(root, now = Date.now()) {
  if (!root || typeof root.querySelectorAll !== "function") return 0;
  let changed = 0;
  for (const n of root.querySelectorAll("[data-since]")) {
    const since = Number(n.getAttribute("data-since"));
    if (!Number.isFinite(since)) continue;
    const text = textFor(since, n.getAttribute("data-age-tpl") || "", now);
    if (n.textContent !== text) { n.textContent = text; changed++; }
  }
  return changed;
}

const _running = new WeakMap();

/** One 1 s timer for `root` (a shadow root or a page), started once. It skips a hidden browser tab and stops when
 *  `alive()` says no (the panel left the page). Returns the timer id. */
export function startTicker(root, alive = () => true) {
  if (!root || _running.has(root)) return _running.get(root) || null;
  const id = setInterval(() => {
    if (!alive()) { clearInterval(id); _running.delete(root); return; }
    if (globalThis.document && globalThis.document.hidden) return;
    tick(root);
  }, 1000);
  _running.set(root, id);
  return id;
}
