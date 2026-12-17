// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
//
// One table for PadSpan's whole UI (T0389): a default sort order for each table, and headers that sort.
//
// Each view built its tables by hand, in the order its data came in, and only the Receivers page could sort. A
// table here takes columns, rows and a row builder. A click on a header sorts by that column, a second click turns
// the order round, and the table's body is drawn again in place, with no view redraw. The order a user chose is
// kept for each table id until the page reloads, so a poll redraw keeps it.

const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);

const _chosen = new Map();   // table id -> { key, dir }, the order a user chose this page load

/** The sort a table uses now: the user's choice for this id, else its default. */
export function sortOf(id, defaultSort) {
  return _chosen.get(id) || defaultSort || null;
}

/** Forget every chosen order (tests). */
export function resetSorts() { _chosen.clear(); }

/** Compare two values for a sort: numbers as numbers, text by the user's language, null and NaN last. */
function compare(a, b, type) {
  const na = a === null || a === undefined || (typeof a === "number" && !Number.isFinite(a)) || a === "";
  const nb = b === null || b === undefined || (typeof b === "number" && !Number.isFinite(b)) || b === "";
  if (na || nb) return na === nb ? 0 : na ? 1 : -1;
  if (type === "num") return Number(a) - Number(b);
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

/** Rows sorted by one column, a stable sort. dir "asc" or "desc"; an empty value stays last either way. */
export function sortRows(rows, column, dir = "asc") {
  if (!column || typeof column.get !== "function") return [...(rows || [])];
  const sign = dir === "desc" ? -1 : 1;
  return (rows || []).map((r, i) => ({ r, i, v: column.get(r) }))
    .sort((x, y) => {
      const nx = x.v === null || x.v === undefined || x.v === "" || (typeof x.v === "number" && !Number.isFinite(x.v));
      const ny = y.v === null || y.v === undefined || y.v === "" || (typeof y.v === "number" && !Number.isFinite(y.v));
      if (nx || ny) return nx === ny ? x.i - y.i : nx ? 1 : -1;
      return (sign * compare(x.v, y.v, column.type)) || (x.i - y.i);
    })
    .map(x => x.r);
}

/**
 * A list of labels and values, such as a device's details: a table with no header and no sort.
 *   el     the view's element helper (ctx.helpers.el)
 *   rows   [[label, value]]: a value is text or a node; an empty value leaves its row out
 *   attrs  attributes for the <table> (default class "table kv")
 */
export function keyValue({ el: mk, rows, attrs = { class: "table kv" } }) {
  const tbody = mk("tbody");
  for (const [k, v] of rows || []) {
    if (v === null || v === undefined || v === "") continue;
    tbody.appendChild(mk("tr", {}, [mk("th", { scope: "row" }, k), mk("td", {}, v)]));
  }
  return mk("table", { ...attrs, "data-table-kind": "key-value" }, [tbody]);
}

/**
 * A sortable table.
 *   el          the view's element helper (ctx.helpers.el)
 *   id          a stable name for this table, such as "object-detail-sources"
 *   columns     [{ key, label, get(row) -> value, type: "num" | "text", first: "asc" | "desc", attrs }]
 *               a column with no get does not sort; first is the order of its first click
 *   rows        the data rows
 *   row         (row) -> a <tr>
 *   defaultSort { key, dir }: the order before any click
 *   attrs       attributes for the <table> (default class "table")
 *   empty       the words that an empty table shows in its one row, already translated by the caller
 *   after       (tbody, sortedRows) -> void, run after each fill: a list that groups or filters its rows
 *               does that work again here, because a sort draws the body again
 */
export function sortableTable({ el: mk, id, columns, rows, row, defaultSort = null, attrs = { class: "table" }, empty = "", after = null }) {
  // The caller's element helper arrives as `el` and is called `mk` here: tests/test_frontend_renders.py reads each
  // call by that name as ctx.helpers.el, which this module never takes from ctx.
  const table = mk("table", { ...attrs, "data-table-id": id });
  const tbody = mk("tbody");
  const heads = [];
  const fill = () => {
    const s = sortOf(id, defaultSort);
    const col = s && columns.find(c => c.key === s.key);
    tbody.innerHTML = "";
    const sorted = col ? sortRows(rows, col, s.dir) : [...(rows || [])];
    for (const r of sorted) tbody.appendChild(row(r));
    if (!(rows || []).length && empty) tbody.appendChild(mk("tr", { "data-table-empty": "" }, mk("td", { colspan: String(columns.length), class: "muted" }, empty)));
    for (const { c, th, mark } of heads) {
      const on = !!(s && s.key === c.key);
      th.setAttribute("aria-sort", on ? (s.dir === "desc" ? "descending" : "ascending") : "none");
      mark.textContent = on ? (s.dir === "desc" ? " ▼" : " ▲") : "";
    }
    if (typeof after === "function") after(tbody, sorted);
  };
  const headRow = mk("tr");
  for (const c of columns) {
    if (typeof c.get !== "function") { headRow.appendChild(mk("th", c.attrs || {}, c.label)); continue; }
    const mark = mk("span", { "aria-hidden": "true", style: "font-size:9px;color:var(--ps-text-accent)" });
    // A column's own title (what the column means) stays; else the header says that it sorts.
    const th = mk("th", { ...(c.attrs || {}), "data-sort-key": c.key, title: (c.attrs && c.attrs.title) || t("Sort by this column"),
                          style: "cursor:pointer;user-select:none;" + ((c.attrs && c.attrs.style) || "") }, [c.label, mark]);
    th.addEventListener("click", () => {
      const now = sortOf(id, defaultSort);
      const dir = now && now.key === c.key ? (now.dir === "desc" ? "asc" : "desc") : (c.first || (c.type === "num" ? "desc" : "asc"));
      _chosen.set(id, { key: c.key, dir });
      fill();
    });
    heads.push({ c, th, mark });
    headRow.appendChild(th);
  }
  table.appendChild(mk("thead", {}, headRow));
  table.appendChild(tbody);
  fill();
  return table;
}
