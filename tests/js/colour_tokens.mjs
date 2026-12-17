// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// The panel's colour tokens (styles.css, the :host rule of --ps-* variables, Projects T0389 Plan step 5).
// day_theme.js maps an inline colour by its property and a variable by its name. A token must map, in every theme
// (Day and the four palettes), to what its hex mapped to in the token's role: --ps-text-*, --ps-muted and
// --ps-faint in color, a --ps-*-line in border, any other in background. Every var(--ps-...) in the views must be
// defined and must stand in a property of its own role.
//
// usage: colour_tokens.mjs <www/padspan-ha dir>
// prints one JSON line: { cases: {name: result}, failures: [...] }

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";

const WWW = process.argv[2];
if (!WWW) { console.error("usage: colour_tokens.mjs <www/padspan-ha dir>"); process.exit(2); }
const DT = await import(pathToFileURL(join(WWW, "day_theme.js")).href);

const cases = {}, failures = [];
const check = (name, ok, detail = "") => {
  cases[name] = ok ? "ok" : `failed${detail ? ": " + detail : ""}`;
  if (!ok) failures.push(name);
};

const css = readFileSync(join(WWW, "styles.css"), "utf8");
const rule = css.match(/:host\{(--ps-muted:[^}]*)\}/);
check("styles.css holds the token rule", !!rule);
const tokens = rule ? [...rule[1].matchAll(/(--ps-[\w-]+):(#[0-9a-f]{6})/g)].map(m => [m[1], m[2]]) : [];
check("the rule holds tokens", tokens.length >= 10, String(tokens.length));

const roleOfToken = (name) => /-line$/.test(name) ? "edge" : /^--ps-(text|muted|faint)/.test(name) ? "text" : "surface";
const roleOfProp = (prop) => prop === "color" ? "text" : /^background/.test(prop) ? "surface" : "edge";
const SAMPLE = { text: ["color", (h) => h], surface: ["background", (h) => h], edge: ["border", (h) => `1px solid ${h}`] };
const THEMES = { day: DT.dayColor, graphite: DT.paletteColor("graphite"), ocean: DT.paletteColor("ocean"),
  dusk: DT.paletteColor("dusk"), contrast: DT.paletteColor("contrast") };
const lastColour = (s) => { const m = String(s).match(/(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\))\s*$/); return m ? m[1] : null; };

for (const [name, hex] of tokens) {
  const [prop, val] = SAMPLE[roleOfToken(name)];
  for (const [theme, fn] of Object.entries(THEMES)) {
    const inline = lastColour(DT.dayDecls(`${prop}:${val(hex)}`, fn).split(":").slice(1).join(":"));
    const sheet = DT.dayCss(`:host{${name}:${hex}}`, fn, false);
    const viaToken = (sheet.match(new RegExp(`${name}:([^;}]+)`)) || [])[1];
    check(`${name} in ${theme} maps as ${prop}:${hex}`, inline !== null && inline === (viaToken || "").trim(),
      `${inline} vs ${viaToken}`);
  }
}

// Every use in the views: defined, and in its own role.
const defined = new Set(tokens.map(t => t[0]));
const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) { if (!/^(lib|vendor)$/.test(f)) walk(p); } else if (p.endsWith(".js")) files.push(p); } };
walk(WWW);
const USE = /(?<![\w-])(color|background(?:-color)?|border(?:-(?:top|right|bottom|left))?(?:-color)?|outline(?:-color)?)\s*:\s*[^;"'`}]*?var\((--ps-[\w-]+)\)/g;
const wrong = [], undef = [];
let uses = 0;
for (const p of files) {
  const src = readFileSync(p, "utf8");
  for (const m of src.matchAll(USE)) {
    uses++;
    if (!defined.has(m[2])) undef.push(`${relative(WWW, p)}: ${m[2]}`);
    else if (roleOfProp(m[1]) !== roleOfToken(m[2])) wrong.push(`${relative(WWW, p)}: ${m[1]} with ${m[2]}`);
  }
  for (const m of src.matchAll(/var\((--ps-[\w-]+)\)/g)) if (!defined.has(m[1])) undef.push(`${relative(WWW, p)}: ${m[1]}`);
}
check("the views use the tokens", uses > 0, String(uses));
check("every token the views use is defined", undef.length === 0, [...new Set(undef)].slice(0, 8).join("; "));
check("every token stands in its own role", wrong.length === 0, wrong.slice(0, 8).join("; "));

// views/colour_tokens.js: the same tokens on the document's own root, for overlays mounted on document.body.
{
  const CT = await import(pathToFileURL(join(WWW, "views", "colour_tokens.js")).href);
  const mod = Object.entries(CT.TOKENS);
  check("colour_tokens.js holds the tokens of styles.css, with the same values",
    JSON.stringify(mod) === JSON.stringify(tokens), `${mod.length} vs ${tokens.length}`);
  const added = [];
  const doc = { head: { appendChild: (n) => added.push(n) }, createElement: () => ({}),
    getElementById: (id) => added.find(n => n.id === id) || null };
  const first = CT.ensureDocumentTokens(doc), second = CT.ensureDocumentTokens(doc);
  check("the document gets one :root rule, once", first === true && second === false && added.length === 1
    && added[0].id === CT.DOCUMENT_STYLE_ID && added[0].textContent === CT.tokenRule(":root"), JSON.stringify(added));
  check("the :root rule names every token", tokens.every(([k, v]) => added[0] && added[0].textContent.includes(`${k}:${v}`)));
  check("no document: nothing, no error", CT.ensureDocumentTokens(null) === false && CT.ensureDocumentTokens({}) === false);
}

// The checks catch what they name.
{
  const sample = 'style:"border:1px solid var(--ps-muted);color:var(--ps-line)"';
  const hits = [...sample.matchAll(USE)].filter(m => roleOfProp(m[1]) !== roleOfToken(m[2]));
  check("the role scan flags a text token in a border and an edge token in a color", hits.length === 2, String(hits.length));
}
{
  // A surface colour under an edge's name: High contrast draws it as a light edge, not as the near-black surface.
  const asSurface = lastColour(DT.dayDecls("background:#071008", THEMES.contrast));
  const misnamed = (DT.dayCss(":host{--ps-ground-line:#071008}", THEMES.contrast).match(/--ps-ground-line:([^;}]+)/) || [])[1];
  check("a token named for the wrong role maps differently", asSurface !== null && asSurface !== (misnamed || "").trim(),
    `${asSurface} vs ${misnamed}`);
}

console.log(JSON.stringify({ cases, failures }));
