// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
/**
 * One beforeunload listener for the whole panel (T0389). A screen that keeps
 * a draft in the browser registers a check by key; the check reads the draft
 * when the page is about to unload, and a true answer makes the browser ask
 * before a reload or a closed tab throws the draft away. The browser words the
 * question itself, so no text here needs a translation.
 *
 * The checks live on window, not in this module: a module loaded twice under
 * two cache-busting queries still shares one list and one listener.
 */

const _store = (typeof window !== "undefined")
  ? (window.__padspanUnsaved || (window.__padspanUnsaved = { checks: new Map(), listening: false }))
  : { checks: new Map(), listening: false };

/** Register (or replace) the check for one draft. check() returns true while the draft holds unsaved work. */
export function watchUnsaved(key, check) {
  _store.checks.set(String(key), check);
  _listen();
}

/** Whether any registered draft holds unsaved work. A check that throws counts as no unsaved work. */
export function anyUnsaved() {
  for (const check of _store.checks.values()) {
    try {
      if (check()) return true;
    } catch (_e) {
      // A check reads screen state that a later render can replace; a failed read must not block the page.
    }
  }
  return false;
}

/** The listener's own body: a browser shows its leave-page question when the event is cancelled. */
export function onBeforeUnload(ev) {
  if (!anyUnsaved()) return undefined;
  ev.preventDefault();
  ev.returnValue = "";
  return "";
}

function _listen() {
  if (_store.listening || typeof window === "undefined" || !window.addEventListener) return;
  window.addEventListener("beforeunload", onBeforeUnload);
  _store.listening = true;
}
