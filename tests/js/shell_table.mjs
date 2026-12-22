// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
//
// panel.js shellTable, the device dialog's one table (T0389), lifted out of panel.js with its el():
//   loaded    with views/data_table.js in: the shared sortable table, its id and its default order
//   fallback  before the module is in: one plain table, the same headers, in defaultSort's order, a missing value
//             last; with no sortable default, the rows' own order
//
// usage: shell_table.mjs <www dir>
// prints one JSON line: { name: {ok, detail} }

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { join } from "node:path";
import { install } from "./dom_shim.mjs";

const WWW = process.argv[2];
install(globalThis);

const results = {};
const check = (name, ok, detail) => { results[name] = { ok: !!ok, detail: ok ? undefined : detail }; };

const src = readFileSync(join(WWW, "panel.js"), "utf-8").replace(/\r\n/g, "\n");
const cut = (from, to) => {
  const a = src.indexOf(from);
  if (a < 0) throw new Error("not in panel.js: " + from);
  return src.slice(a, src.indexOf(to, a) + to.length);
};
const make = new Function("DATA_TABLE",
  cut("function el(tag, attrs={}, children=[]){", "\n}\n") + cut("function shellTable(opts){", "\n}\n") + "return { el, shellTable };");

const findAll = (n, p, acc = []) => { if (p(n)) acc.push(n); for (const c of n.childNodes || []) findAll(c, p, acc); return acc; };
const cells = (table) => findAll(findAll(table, (n) => n.tagName === "TBODY")[0], (n) => n.tagName === "TR")
  .map((tr) => findAll(tr, (n) => n.tagName === "TD")[0].textContent);
const heads = (table) => findAll(table, (n) => n.tagName === "TH").map((th) => th.childNodes[0] ? th.childNodes[0].textContent : th.textContent);

const ROWS = [{ n: "a", v: -70 }, { n: "b", v: null }, { n: "c", v: -50 }];
const opts = (el) => ({
  id: "shell-test", rows: ROWS,
  columns: [{ key: "n", label: "Name", get: (r) => r.n }, { key: "v", label: "dBm", get: (r) => r.v, type: "num" }, { key: "x", label: "Note" }],
  row: (r) => el("tr", {}, [el("td", {}, r.n), el("td", {}, String(r.v)), el("td", {}, "")]),
  defaultSort: { key: "v", dir: "desc" },
});

{
  const { el, shellTable } = make(null);
  const tbl = shellTable(opts(el));
  check("fallback: a plain table, no sort headers", tbl.tagName === "TABLE" && !findAll(tbl, (n) => n.getAttribute && n.getAttribute("data-sort-key")).length);
  check("fallback: the same headers", JSON.stringify(heads(tbl)) === JSON.stringify(["Name", "dBm", "Note"]), heads(tbl));
  check("fallback: in the default order, a missing value last", JSON.stringify(cells(tbl)) === JSON.stringify(["c", "a", "b"]), cells(tbl));
  const plain = shellTable({ ...opts(el), defaultSort: null });
  check("fallback: no default sort keeps the rows' order", JSON.stringify(cells(plain)) === JSON.stringify(["a", "b", "c"]), cells(plain));
}
{
  const DT = await import(pathToFileURL(join(WWW, "views", "data_table.js")).href);
  DT.resetSorts();
  const { el, shellTable } = make(DT);
  const tbl = shellTable(opts(el));
  check("loaded: the shared table with its id", tbl.getAttribute("data-table-id") === "shell-test");
  check("loaded: in the default order", JSON.stringify(cells(tbl)) === JSON.stringify(["c", "a", "b"]), cells(tbl));
  check("loaded: sortable headers", findAll(tbl, (n) => n.getAttribute && n.getAttribute("data-sort-key")).length === 2);
}

console.log(JSON.stringify(results));
