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

const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);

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
