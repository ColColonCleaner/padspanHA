// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The panel's colour tokens on the document's own root (Projects T0389 Plan step 5).
//
// styles.css defines the tokens (--ps-*) on :host, inside each panel element's shadow root. An overlay that a view
// mounts on document.body (a sheet, a dialog, a bubble) sits outside every shadow root, so it reads the document's
// own values. ensureDocumentTokens puts the same night values on :root once. day_theme.js rewrites only what lies
// inside a shadow root, so such an overlay keeps its night colours in every theme, as its hex colours did.
// tests/js/colour_tokens.mjs checks that TOKENS equals the :host rule in styles.css.

export const TOKENS = {
  "--ps-muted": "#94a3b8",
  "--ps-text": "#e2e8f0",
  "--ps-text-accent": "#52b788",
  "--ps-faint": "#64748b",
  "--ps-text-warn": "#fbbf24",
  "--ps-text-mint": "#a7f3d0",
  "--ps-text-amber": "#f59e0b",
  "--ps-text-soft": "#cbd5e1",
  "--ps-text-bad": "#f87171",
  "--ps-text-teal": "#5eead4",
  "--ps-text-rose": "#fca5a5",
  "--ps-text-sky": "#7dd3fc",
  "--ps-accent-line": "#52b788",
  "--ps-line": "#1b3526",
  "--ps-amber-line": "#f59e0b",
  "--ps-bad-line": "#7f1d1d",
  "--ps-ground": "#071008",
  "--ps-bg": "#0a150e",
};

export const DOCUMENT_STYLE_ID = "padspan-ps-tokens";

/** The tokens as one CSS rule for `selector`. */
export function tokenRule(selector = ":root") {
  return `${selector}{${Object.entries(TOKENS).map(([k, v]) => `${k}:${v}`).join(";")}}`;
}

/** Put the tokens on the document's :root, once. Returns true when it added the rule. */
export function ensureDocumentTokens(doc = globalThis.document) {
  try {
    if (!doc || !doc.head || typeof doc.createElement !== "function") return false;
    if (typeof doc.getElementById === "function" && doc.getElementById(DOCUMENT_STYLE_ID)) return false;
    const st = doc.createElement("style");
    st.id = DOCUMENT_STYLE_ID;
    st.textContent = tokenRule(":root");
    doc.head.appendChild(st);
    return true;
  } catch (_) {
    return false;   // no document to style: the overlays keep the browser's own colours
  }
}
