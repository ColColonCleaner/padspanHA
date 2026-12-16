// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The panel's dialog (panel.js _openModal and _closeModal), RUN: the two methods are lifted from the shipped
// panel.js and run on a small host. The opener of a dialog hears each close once: the Close button, Escape, a click
// on the backdrop, the dialog replaced by another, and a second close that finds nothing open (T0389). views/ask.js
// answers "no" through that callback, so a close it never heard left its question unanswered.
//
// usage: panel_modal.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: panel_modal.mjs <www/padspan-ha dir>"); process.exit(2); }
install(globalThis);

const cases = {}, failures = [];
function check(name, ok, got) { cases[name] = !!ok; if (!ok) failures.push({ name, got }); }

const src = readFileSync(join(WWW, "panel.js"), "utf8").replace(/\r\n/g, "\n");
const head = "  _openModal(title, bodyNode, subtitle=\"\", onClose=null){";
const tail = "\n  // ── Tag/Rename Prompt";
const h = src.indexOf(head), t = src.indexOf(tail, h);
if (h < 0 || t < 0) { console.log(JSON.stringify({ cases, failures: [{ name: "lift", got: "methods not found" }] })); process.exit(0); }
const METHODS = src.slice(h, t);

// The window's keydown listeners, so Escape can be sent and a dropped listener shows.
const winL = [];
const win = { addEventListener(tp, f) { if (tp === "keydown") winL.push(f); },
              removeEventListener(tp, f) { const i = winL.indexOf(f); if (i >= 0) winL.splice(i, 1); } };
function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v);
  for (const c of [].concat(children)) n.append(typeof c === "string" ? document.createTextNode(c) : c);
  return n;
}
const Host = new Function("el", "t", "DIALOG_KEYS", "window", `return class Host {${METHODS}}`)(el, s => s, null, win);

function host() {
  const p = new Host();
  p.$modal = document.createElement("div");
  return p;
}
const counter = () => { const f = () => { f.n++; }; f.n = 0; return f; };
const overlayOf = (p) => p.$modal.children[0];
const closeButton = (p) => p.$modal.querySelector("button.close");

{
  const p = host(), heard = counter();
  p._openModal("A", "body", "", heard);
  closeButton(p).click();
  check("close button: the opener hears it once", heard.n === 1, heard.n);
  check("close button: the dialog hides and its Escape listener goes",
    p.$modal.classList.contains("hidden") && winL.length === 0, { hidden: p.$modal.classList.contains("hidden"), listeners: winL.length });
}
{
  const p = host(), heard = counter();
  p._openModal("A", "body", "", heard);
  [...winL].forEach(f => f({ key: "a" }));
  check("a letter typed in the dialog does not close it", heard.n === 0 && winL.length === 1, heard.n);
  [...winL].forEach(f => f({ key: "Escape" }));
  check("Escape: the opener hears it once", heard.n === 1 && winL.length === 0, { heard: heard.n, listeners: winL.length });
}
{
  const p = host(), heard = counter();
  p._openModal("A", "body", "", heard);
  const ov = overlayOf(p);
  ov.dispatchEvent({ type: "click", target: ov.children[0] });
  check("a click inside the dialog does not close it", heard.n === 0, heard.n);
  ov.dispatchEvent({ type: "click", target: ov });
  check("a click on the backdrop: the opener hears it once", heard.n === 1, heard.n);
}
{
  const p = host(), first = counter(), second = counter();
  p._openModal("A", "body", "", first);
  p._openModal("B", "body", "", second);
  check("a dialog replaced by another: its opener hears it once, the new one nothing yet",
    first.n === 1 && second.n === 0 && winL.length === 1, { first: first.n, second: second.n, listeners: winL.length });
  p._closeModal();
  p._closeModal();
  check("the second close finds nothing open: each opener heard exactly one close",
    first.n === 1 && second.n === 1 && winL.length === 0, { first: first.n, second: second.n });
}
{
  const p = host();
  p._openModal("A", "body", "", () => { throw new Error("opener failed"); });
  const warned = console.warn; let w = 0; console.warn = () => { w++; };
  let threw = false;
  try { p._closeModal(); } catch (e) { threw = true; }
  console.warn = warned;
  check("an opener that throws does not stop the close", !threw && w === 1 && p.$modal.classList.contains("hidden"), { threw, w });
}

console.log(JSON.stringify({ cases, failures }));
