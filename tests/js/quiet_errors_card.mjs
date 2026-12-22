// Diagnostics' "Errors PadSpan handled quietly" card (quiet_errors.py), RUN (T0389): an administrator's only; asked
// for once (padspan_ha/quiet_errors) and drawn with each site's last error; never in the report to send above it; the
// real house's errors not asked for while the sample house shows, except on the website demo.
//
// usage: quiet_errors_card.mjs <repo root>
// prints one JSON line: { cases: {name: result}, failures: [...] }
import { pathToFileURL } from "node:url";
const ROOT = process.argv[2];
const { install } = await import(pathToFileURL(ROOT + "/tests/js/dom_shim.mjs").href);
install(globalThis);
const DIAG = await import(pathToFileURL(ROOT + "/custom_components/padspan_ha/www/padspan-ha/views/diagnostics.js").href);

const failures = [];
const cases = {};
const check = (name, ok, detail) => { if (cases[name] !== false) cases[name] = !!ok; if (!ok) failures.push({ name, detail: detail === undefined ? null : detail }); };

// The card keeps its answer 30 s: each case starts a minute later.
const realNow = Date.now;
let shift = 0;
Date.now = () => realNow() + shift;
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(r => (globalThis._realSetTimeout || setTimeout)(r, 0)); };

function el(tag, attrs = {}, children = []) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === "class") n.className = v; else if (k === "id") n.id = v; else if (k === "style") n.setAttribute("style", v);
    else if (v !== undefined && v !== null) n.setAttribute(k, String(v));
  }
  if (!Array.isArray(children)) children = [children];
  for (const c of children) { if (c == null) continue; n.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c); }
  return n;
}
const all = (n, out = []) => { for (const c of (n.childNodes || n.children || [])) { out.push(c); all(c, out); } return out; };
const SITES = [{ site: "snapshot:areas", count: 3, type: "ValueError", text: "Kitchen light.kitchen_valance", at: 1765000000 },
  { site: "presence:poll_interval", count: 2, type: "", text: "", at: null }];

async function draw({ admin = true, dataMode = "live", demo = false } = {}) {
  shift += 60000;
  const sent = [];
  const ctx = {
    hass: { user: { is_admin: admin }, ...(demo ? { padspan_demo: true } : {}) },
    state: { view: "diagnostics", dataMode, version: "0", buildId: "b", timing: {}, wsCounts: {}, status: {}, versionInfo: {},
      roomTagMap: {}, maps: { list: [] }, diag: null, live: { snapshot: { objects: { list: [] } } } },
    toast: () => {},
    helpers: { el, helpBtn: () => el("button", {}, "?"), errorText: (e) => String(e && e.message || e) },
    actions: { callWS: async (p) => { sent.push(p); return p && p.type === "padspan_ha/quiet_errors" ? { sites: SITES } : {}; } },
  };
  const root = DIAG.render(ctx);
  await settle();
  const card = all(root).find(n => n.getAttribute && n.getAttribute("data-quiet-errors") !== null) || null;
  const ta = all(root).find(n => n.localName === "textarea");
  return { sent, card, text: card ? card.textContent : "", report: ta ? String(ta.value) : null };
}
const asked = (r) => r.sent.filter(p => p && p.type === "padspan_ha/quiet_errors").length;

const plain = await draw({ admin: false });
check("admin-only", plain.card === null && asked(plain) === 0, { card: !!plain.card, sent: plain.sent });

const live = await draw();
check("shown", !!live.card && asked(live) === 1 && live.text.includes("Errors PadSpan handled quietly")
  && live.text.includes("ValueError: Kitchen light.kitchen_valance") && live.text.includes("counted only"), { sent: live.sent, text: live.text });
check("not-in-report", typeof live.report === "string" && live.report.includes('"ui"') && !live.report.includes("kitchen_valance")
  && !live.report.toLowerCase().includes("quiet"), String(live.report).slice(0, 400));

const sample = await draw({ dataMode: "sample" });
check("sample", !!sample.card && asked(sample) === 0 && sample.text.includes("Not shown in Sample mode. Switch to Live to see your own."), { sent: sample.sent, text: sample.text });

const demo = await draw({ dataMode: "sample", demo: true });
check("demo", !!demo.card && asked(demo) === 1 && demo.text.includes("ValueError: Kitchen light.kitchen_valance"), { sent: demo.sent, text: demo.text });

process.stdout.write(JSON.stringify({ cases, failures }) + "\n", () => process.exit(0));
