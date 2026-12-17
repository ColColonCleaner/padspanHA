// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// One way to ask the user before an action, for PadSpan's whole UI (T0389).
//
// Views asked in two ways: the browser's blocking confirm(), prompt() and alert(), which stop the page, take no
// theme and cannot be tested, and a hand-made pair of Yes and No buttons that replaced the asking button.
// ask() opens the panel's own dialog (ctx.actions.openModal), with translated buttons, the dialog's keyboard
// handling (views/dialog_keys.js), and a promise. A dialog closed by Escape or by a click outside it answers false.
// A view with no panel dialog (the sidebar Atlas, a wall screen, the WLED workbench in the Lights popover) gets the
// same question in a box over the page (overlayAsk below).

const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);
// Escape, Tab and the focus for the box over the page. Optional: missing, Escape still answers no.
const KEYS = await import(`./dialog_keys.js${new URL(import.meta.url).search}`).catch(() => null);

/** True when the view runs in the panel, whose own dialog is ctx.actions.openModal, built with ctx.helpers.el. */
const _inPanel = (ctx) => !!(ctx && ctx.actions && typeof ctx.actions.openModal === "function"
  && ctx.helpers && typeof ctx.helpers.el === "function");

/**
 * Ask a yes-or-no question. Resolves true for yes, false for no or a closed dialog.
 *   ctx      the view's context
 *   title    the dialog's title
 *   text     the question, one or more sentences
 *   yes      the yes button's words, such as t("Delete"); default t("OK")
 *   no       the no button's words; default t("Cancel")
 *   danger   true for an action that deletes or cannot be undone: the yes button shows it
 */
export function ask(ctx, { title = "", text = "", yes = "", no = "", danger = false } = {}) {
  if (!_inPanel(ctx)) return overlayAsk({ title: title || text, text: title ? text : "", yes, no, danger });
  const mk = ctx.helpers.el;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); };
    const yesBtn = mk("button", { class: "btn" + (danger ? " danger" : ""), "data-ask": "yes" }, yes || t("OK"));
    const noBtn = mk("button", { class: "btn inline", "data-ask": "no" }, no || t("Cancel"));
    yesBtn.addEventListener("click", () => { finish(true); ctx.actions.closeModal(); });
    noBtn.addEventListener("click", () => { finish(false); ctx.actions.closeModal(); });
    const body = mk("div", { "data-ask-dialog": "" }, [
      mk("div", { style: "white-space:pre-line;line-height:1.5;margin-bottom:14px" }, text),
      mk("div", { style: "display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap" }, [noBtn, yesBtn]),
    ]);
    ctx.actions.openModal(title, body, "", () => finish(false));
  });
}

/** Tell the user one thing, with one button. Resolves when the dialog closes. */
export function tell(ctx, { title = "", text = "", ok = "" } = {}) {
  if (!_inPanel(ctx)) return overlayAsk({ title: title || text, text: title ? text : "", yes: ok, no: false }).then(() => undefined);
  const mk = ctx.helpers.el;
  return new Promise((resolve) => {
    let done = false;
    const finish = () => { if (done) return; done = true; resolve(); };
    const okBtn = mk("button", { class: "btn", "data-ask": "ok" }, ok || t("OK"));
    okBtn.addEventListener("click", () => { finish(); ctx.actions.closeModal(); });
    ctx.actions.openModal(title, mk("div", { "data-ask-dialog": "" }, [
      mk("div", { style: "white-space:pre-line;line-height:1.5;margin-bottom:14px" }, text),
      mk("div", { style: "display:flex;justify-content:flex-end" }, [okBtn]),
    ]), "", finish);
  });
}

/** Ask for one line of text. Resolves the trimmed text, or null for Cancel or a closed dialog. */
export function askText(ctx, { title = "", text = "", value = "", placeholder = "", yes = "", no = "" } = {}) {
  if (!_inPanel(ctx)) {
    return overlayAsk({ title: title || text, text: title ? text : "", yes, no, field: { type: "text", value, placeholder } })
      .then(v => (v === false ? null : String(v).trim()));
  }
  const mk = ctx.helpers.el;
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); };
    const input = mk("input", { type: "text", placeholder, "data-ask": "text", style: "width:100%;box-sizing:border-box" });
    input.value = value;
    const okBtn = mk("button", { class: "btn", "data-ask": "yes" }, yes || t("OK"));
    const noBtn = mk("button", { class: "btn inline", "data-ask": "no" }, no || t("Cancel"));
    const accept = () => { finish(input.value.trim()); ctx.actions.closeModal(); };
    okBtn.addEventListener("click", accept);
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") accept(); });
    noBtn.addEventListener("click", () => { finish(null); ctx.actions.closeModal(); });
    ctx.actions.openModal(title, mk("div", { "data-ask-dialog": "" }, [
      text ? mk("div", { style: "line-height:1.5;margin-bottom:10px" }, text) : null,
      input,
      mk("div", { style: "display:flex;gap:8px;justify-content:flex-end;margin-top:12px" }, [noBtn, okBtn]),
    ].filter(Boolean)), "", () => finish(null));
  });
}

// ── With no panel dialog: a box over the page ──────────────────────────────

function _mk(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "style") n.setAttribute("style", v);
    else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  for (const c of [].concat(children)) {
    if (c === null || c === undefined) continue;
    n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
  }
  return n;
}

/**
 * The question in a box over the page, for a view with no panel dialog. It was lights_map.js confirmAsk, the box
 * that an unlock and the alarm's code ask in, which now calls it. Resolves false for Cancel, Escape or a tap beside
 * the box, and true for yes, or with a field, the text typed. Enter never says yes by itself: Cancel holds the focus,
 * or the field, where Enter says yes.
 *   label    the box's aria-label (default: title)
 *   title    the bold first line, the question itself
 *   text     more lines below it
 *   field    null, or { type, inputmode, placeholder, label, value, need }: need, yes does nothing until text is typed.
 *            The field is cleared when the box closes, so a code is never kept.
 *   yes      the yes button's words (default t("OK")); no: Cancel's words, or false for no Cancel (a message)
 *   danger   true for an action that deletes or cannot be undone: the yes button shows it
 */
export function overlayAsk({ label = "", title = "", text = "", field = null, yes = "", no = "", danger = false } = {}) {
  return new Promise((resolve) => {
    const el = _mk;
    const overlay = document.createElement("div");
    overlay.style.cssText = "position:fixed;inset:0;background:rgba(3,8,5,.62);z-index:10002;"
      + "display:flex;align-items:center;justify-content:center;"
      + "backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)";
    let done = false, release = () => {}, input = null;
    const onKey = (e) => { if (e && e.key === "Escape") finish(false); };
    const finish = (v) => {
      if (done) return;
      done = true;
      document.removeEventListener("keydown", onKey, true);
      overlay.remove();
      release();
      if (input) input.value = "";
      resolve(v);
    };
    const accept = () => {
      if (!input) { finish(true); return; }
      const typed = String(input.value || "");
      if (field.need && !typed) { try { input.focus(); } catch (_) { /* no focus to give */ } return; }
      finish(typed);
    };
    overlay.addEventListener("click", e => { if (e.target === overlay) finish(false); });
    const box = el("div", { role: "alertdialog", "aria-label": label || title, "data-ask-box": "", style:
      "background:linear-gradient(180deg,#101f15,#0b1710);border:1px solid rgba(120,190,155,.26);"
      + "border-radius:16px;padding:20px;width:300px;max-width:90vw;"
      + "color:var(--ps-text);font-family:Inter,system-ui,sans-serif;"
      + "box-shadow:0 20px 60px rgba(0,0,0,.65)" });
    if (title) box.appendChild(el("div", { "data-ask": "title", style: "font-weight:700;font-size:15px;margin-bottom:14px;white-space:pre-line" }, title));
    if (text) box.appendChild(el("div", { "data-ask": "body", style: "font-size:13px;line-height:1.5;margin-bottom:14px;white-space:pre-line;color:var(--ps-text-soft)" }, text));
    if (field) {
      input = el("input", { type: field.type || "text", autocomplete: "off", "data-ask": "text", "aria-label": field.label || field.placeholder || title,
        placeholder: field.placeholder || "", inputmode: field.inputmode || "text",
        style: "box-sizing:border-box;width:100%;margin-bottom:12px;padding:9px 10px;font-size:15px;border-radius:10px;"
          + "background:#0a140e;color:var(--ps-text);border:1px solid rgba(120,190,155,.3)",
        onkeydown: (e) => { if (e && e.key === "Enter") { e.preventDefault(); accept(); } } });
      if (field.value) input.value = String(field.value);
      box.appendChild(input);
    }
    const yesBtn = el("button", { "data-ask": "yes",
      style: "flex:1;padding:9px;font-weight:700;font-size:13px;border-radius:10px;cursor:pointer;color:var(--ps-text);"
        + (danger ? "background:rgba(127,29,29,.9);border:1px solid rgba(248,113,113,.6)" : "background:var(--ps-pine);border:1px solid var(--ps-accent-line)"),
      onclick: (e) => { e.stopPropagation(); accept(); },
    }, yes || t("OK"));
    const noBtn = no === false ? null : el("button", { "data-ask": "no",
      style: "padding:9px 14px;font-size:13px;border-radius:10px;cursor:pointer;"
        + "background:rgba(255,255,255,.04);border:1px solid rgba(120,190,155,.18);color:var(--ps-muted)",
      onclick: (e) => { e.stopPropagation(); finish(false); },
    }, no || t("Cancel"));
    box.appendChild(el("div", { style: "display:flex;gap:8px" }, [yesBtn, noBtn].filter(Boolean)));
    overlay.appendChild(box);
    document.body.appendChild(overlay);
    const focus = input || noBtn || yesBtn;
    if (KEYS && typeof KEYS.holdKeys === "function") release = KEYS.holdKeys(box, { close: () => finish(false), modal: true, focus });
    else document.addEventListener("keydown", onKey, true);
    try { focus.focus(); } catch (_) { /* no focus to give */ }
  });
}
