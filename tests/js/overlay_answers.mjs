// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// The box over the page that views/ask.js overlayAsk opens for a view with no panel dialog (T0389), answered as a
// harness's stubs of the browser's confirm() and prompt() say, so its cases keep their answers:
//   a box with a field   prompt(question, value): the text typed, or null for Cancel
//   a yes-or-no box      confirm(question): true for yes, anything else for Cancel; no stub is Cancel
//   a message            its one button
// The stub runs when the box opens, and the button is pressed one microtask later, as a person answers after a look.

export function answerOverlayAsks(doc = globalThis.document) {
  const body = doc.body;
  const append = body.appendChild.bind(body);
  body.appendChild = (node) => {
    const r = append(node);
    const box = node && typeof node.querySelector === "function" ? node.querySelector("[data-ask-box]") : null;
    if (box) answer(box);
    return r;
  };
}

function answer(box) {
  const q = (sel) => box.querySelector(sel);
  const question = [q('[data-ask="title"]'), q('[data-ask="body"]')].filter(Boolean).map(n => n.textContent).join("\n\n");
  const input = q('[data-ask="text"]'), yes = q('[data-ask="yes"]'), no = q('[data-ask="no"]');
  let press = yes;
  if (input) {
    const typed = typeof globalThis.prompt === "function" ? globalThis.prompt(question, input.value) : null;
    if (typed === null || typed === undefined) press = no;
    else input.value = String(typed);
  } else if (no) {
    press = (typeof globalThis.confirm === "function" && globalThis.confirm(question) === true) ? yes : no;
  }
  queueMicrotask(() => { if (press) press.click(); });
}
