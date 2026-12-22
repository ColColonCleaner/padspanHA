// PadSpan HA — BLE Room-Presence Tracking for Home Assistant
// Copyright (C) 2026 Garry Broeckling
// Licensed under the GNU General Public License v3.0
// See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
/**
 * Monitor view — system health and diagnostics dashboard.
 * Sub-tabs: Diagnostics | Zones | Insights | Health | Diag Export | Debug.
 * Acts as a container that renders the active sub-tab; each sub-tab focuses
 * on a different aspect of system state (BLE coverage, zone config, performance).
 */

const { pickName, hideIrks } = await import(`./device_name.js${new URL(import.meta.url).search}`);
// A big crowd's strangers not heard for 15 minutes, asked for when this screen opens (views/held_objects.js).
const HELD = await import(`./held_objects.js${new URL(import.meta.url).search}`);
// The shared sortable table (T0389).
const DT = await import(`./data_table.js${new URL(import.meta.url).search}`);

// Signal quality, per scanner (Diagnostics + Insights tabs).
//
// Averaging RSSI across every advertisement a scanner merely overhears
// makes "quality" meaningless in practice: most BLE traffic in a real
// house is someone else's phone two rooms away, or a passing car, so a
// busy, healthy scanner reads no differently than a broken one — the
// average trends toward "Poor" regardless of how well it actually covers
// the devices near it (2026-09-06: "the radios all say poor, this
// tab is garbage"). Instead: for each device, only its STRONGEST scanner
// (the one hearing it loudest) gets credit for that reading. That measures
// how well a scanner covers what is actually close to it, which is what
// "signal quality" should mean here — not how much distant noise it
// happens to also pick up.
export function _scannerQuality(ads) {
  const bestPerAddr = new Map();
  for (const ad of ads) {
    const addr = ad.address || "";
    if (!addr || ad.rssi == null || !ad.source) continue;
    const cur = bestPerAddr.get(addr);
    if (!cur || ad.rssi > cur.rssi) bestPerAddr.set(addr, { source: ad.source, rssi: ad.rssi });
  }
  const stats = {};
  for (const { source, rssi } of bestPerAddr.values()) {
    const s = (stats[source] = stats[source] || { rssiSum: 0, count: 0 });
    s.rssiSum += rssi;
    s.count++;
  }
  return stats;
}

export function _qualityGrade(avg) {
  if (avg == null) return { label: "—", color: "#64748b" };
  if (avg >= -60) return { label: "Excellent", color: "#52b788" };
  if (avg >= -70) return { label: "Good", color: "#81c784" };
  if (avg >= -80) return { label: "Fair", color: "#ffd54f" };
  return { label: "Poor", color: "#ef5350" };
}

/**
 * One receiver table for Diagnostics' Per-Receiver Breakdown and Insights' Signal Quality, on the shared sortable
 * table: the most devices first before any click, and a click on a row opens the receiver.
 *   rows   [{ src, name, devs, radio }]
 *   kind   the rows' data-table, "now" or "totals": with data-src, the focus finds the row again after a poll
 *          redraw (dialog_keys.js)
 *   pad    the cells' padding; widths  the five column widths; gradeLabel  the last column's heading
 */
function _receiverTable(ctx, _sid, { id, kind, rows, ads, pad, widths, gradeLabel }) {
  const { el } = ctx.helpers;
  const quality = _scannerQuality(ads);
  const data = rows.map(r => {
    const q = quality[r.src];
    return { ...r, avg: q && q.count > 0 ? Math.round(q.rssiSum / q.count) : null };
  });
  const th = (w, align, extra = "") => ({ style: `text-align:${align};padding:${pad};color:var(--ps-muted);font-weight:600;width:${w};${extra}` });
  const rssiTip = "Average RSSI of each device's OWN strongest receiver only — a device closer to another receiver doesn't count against this one.";
  return DT.sortableTable({
    el, id, rows: data,
    attrs: { style: "width:100%;font-size:12px;border-collapse:collapse;table-layout:fixed" },
    columns: [
      { key: "id", label: "ID", get: r => _sid(r.src), attrs: th(widths[0], "left") },
      { key: "scanner", label: "Scanner", get: r => r.name, attrs: th(widths[1], "left", "overflow:hidden;text-overflow:ellipsis") },
      { key: "devices", label: "Devices", get: r => r.devs, type: "num", attrs: th(widths[2], "right") },
      { key: "rssi", label: "Best-RSSI", get: r => r.avg, type: "num", attrs: { ...th(widths[3], "right"), title: rssiTip } },
      { key: "grade", label: gradeLabel, get: r => r.avg, type: "num", attrs: th(widths[4], "left") },
    ],
    defaultSort: { key: "devices", dir: "desc" },
    row: r => {
      const { label: grade, color: gradeColor } = _qualityGrade(r.avg);
      const tr = el("tr", { style: "cursor:pointer", "data-src": r.src, "data-table": kind });
      tr.addEventListener("mouseenter", () => { tr.style.background = "rgba(255,255,255,0.04)"; });
      tr.addEventListener("mouseleave", () => { tr.style.background = ""; });
      tr.addEventListener("click", () => { if (r.radio) ctx.actions.showScannerDetail(r.radio); });
      const rn = ctx.helpers.radioName(r.src);
      tr.appendChild(el("td", { style: `padding:${pad};font-family:monospace;font-weight:700;font-size:11px;letter-spacing:.04em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ps-text-sky)`, title: (rn ? rn + " · " : "") + r.src }, _sid(r.src)));
      tr.appendChild(el("td", { style: `padding:${pad};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--ps-text-sky);text-decoration:underline;text-decoration-color:rgba(125,211,252,0.35);text-underline-offset:2px`, title: r.name }, r.name));
      tr.appendChild(el("td", { style: `padding:${pad};text-align:right` }, String(r.devs)));
      tr.appendChild(el("td", { style: `padding:${pad};text-align:right;font-family:monospace` }, r.avg !== null ? `${r.avg}` : "—"));
      tr.appendChild(el("td", { style: `padding:${pad};color:${gradeColor};font-weight:600` }, grade));
      return tr;
    },
  });
}

export function render(ctx){
  const { el, helpBtn, radioShortId } = ctx.helpers;
  const _sid = (source) => radioShortId ? radioShortId(source || "") : "";
  const snap = (ctx.state.live && ctx.state.live.snapshot) || null;
  const root = el("section",{id:"monitor"});

  // Header
  root.appendChild(el("div",{class:"row",style:"align-items:center;gap:8px;margin-bottom:14px"},[
    el("h2",{style:"margin:0"},"Monitor"),
    helpBtn("monitor"),
  ]));

  // ── Sub-tab bar ──
  if(!ctx.state._monitorTab) ctx.state._monitorTab = "diagnostics";
  const activeTab = ctx.state._monitorTab;
  const setTab = (t) => { ctx.state._monitorTab = t; ctx.actions.renderRooms(); };

  const TABS = [["diagnostics","Calls and timing"],["zones","Zones"],["insights","Signal and coverage"],["health","Quick status"],["diag_export","Export for support"],["debug","Debug"]];
  const tabBar = el("div",{class:"tabs",style:"margin-bottom:14px;flex-wrap:wrap;gap:4px"});
  for(const [id,label] of TABS){
    tabBar.appendChild(el("button",{
      class:"tab"+(activeTab===id?" active":""),
      onclick:()=>setTab(id),
    },label));
  }
  root.appendChild(tabBar);

  if(activeTab === "zones"){ root.appendChild(_zones(ctx, el)); return root; }
  if(activeTab === "insights"){ root.appendChild(_insights(ctx, el, _sid)); return root; }
  if(activeTab === "health"){ root.appendChild(_health(ctx, el)); return root; }
  if(activeTab === "diag_export"){ root.appendChild(_diagExport(ctx, el)); return root; }
  if(activeTab === "debug"){ root.appendChild(_debug(ctx, el)); return root; }

  // ═══════════════════════════════════════════════════════════════════════════
  // DIAGNOSTICS TAB (default)
  // ═══════════════════════════════════════════════════════════════════════════
  const _quietMode = !!(ctx.state.settings && ctx.state.settings.quiet_mode);
  const grid = el("div",{class:"grid grid-wide"});

  // ── BLE Diag Errors (top-level warning) ──
  const bleDiag = snap && snap.ble && snap.ble.diag;
  if(bleDiag && bleDiag.ok === false){
    const errors = (bleDiag.errors || []).join("; ") || "BLE subsystem unhealthy";
    root.appendChild(el("div",{class:"card",style:"border:1px solid var(--ps-bad-line);background:#1a0a0a;margin-bottom:14px"},[
      el("div",{style:"font-weight:700;color:#ef5350;margin-bottom:4px"},"BLE Feed Unhealthy"),
      el("div",{style:"font-size:12px;color:var(--ps-text-rose)"}, errors),
      el("div",{class:"muted",style:"font-size:11px;margin-top:6px"},"Try restarting Home Assistant (Settings → System → Restart)."),
    ]));
  }

  // ── Websocket Call Counts ──
  const wsCounts = ctx.state.wsCounts || {};
  const wsLines = Object.keys(wsCounts).sort().map(k=>`${k}: ${wsCounts[k]}`).join("\n") || "No websocket calls yet.";
  grid.appendChild(el("div",{class:"card"},[
    el("div",{style:"font-weight:700"},"Websocket Call Counts (UI)"),
    el("pre",{class:"mono",style:"max-height:240px;overflow:auto;font-size:11px"}, wsLines),
    el("div",{class:"muted",style:"font-size:11px;margin-top:6px"},"Helps detect if a button is wired (counts should increase when clicked)."),
  ]));

  // ── Timing ──
  grid.appendChild(el("div",{class:"card"},[
    el("div",{style:"font-weight:700"},"Timing"),
    el("div",{class:"mono"}, `Last refresh: ${ctx.state.timing.lastRefreshMs ?? "\u2014"}ms`),
    el("div",{class:"mono"}, `Last diagnostics: ${ctx.state.timing.lastDiagMs ?? "\u2014"}ms`),
  ]));

  // ── BLE Objects Summary ──
  const objSummary = snap && snap.objects && snap.objects.summary;
  if(objSummary){
    const total = objSummary.total || 0;
    const ble = objSummary.ble || 0;
    const unid = objSummary.unidentified || 0;

    // Quiet mode: how many objects the filter hides (not labelled, identified or followed).
    const quietList = _quietMode ? (snap.objects.list || []) : [];
    const quietHidden = _quietMode
      ? (quietList.filter(o => !o.user_label && !o.identified
          && !(ctx.actions.followedHas && ctx.actions.followedHas(o.address || o.key || ""))).length)
      : 0;
    // Tracked and hidden add up to the list.
    const displayTotal = _quietMode ? quietList.length - quietHidden : total;

    const unidBadge = _quietMode ? null : (unid > 0
      ? el("span",{...ctx.helpers.asButton, class:"badge warn",style:"cursor:pointer"}, `${unid} unidentified`)
      : el("span",{class:"badge"}, "All identified"));
    if(unidBadge && unid > 0){
      unidBadge.addEventListener("click", ()=>{
        ctx.state.view = "objects";
        ctx.actions.renderRooms();
      });
      unidBadge.title = "Click to view in Devices → By Room";
    }

    grid.appendChild(el("div",{class:"card"},[
      el("div",{style:"font-weight:700"},"BLE Objects"),
      el("div",{class:"row",style:"gap:8px;flex-wrap:wrap;margin-top:8px"},[
        el("span",{class:"badge"}, `${displayTotal} ${_quietMode ? "tracked" : "total"}`),
        _quietMode ? null : el("span",{class:"badge"}, `${ble} BLE ads`),
        quietHidden > 0 ? el("span",{class:"muted",style:"font-size:11px;color:var(--ps-faint);white-space:nowrap;align-self:center"}, `${quietHidden} hidden (quiet mode)`) : null,
        unidBadge,
      ].filter(Boolean)),
    ]));
  } else {
    grid.appendChild(el("div",{class:"card"},[
      el("div",{style:"font-weight:700"},"BLE Objects"),
      el("div",{class:"muted"},"No live snapshot \u2014 switch to Live mode to see BLE metrics."),
    ]));
  }

  // ── Per-Scanner Breakdown ──
  const radios = (snap && snap.ble && snap.ble.radios) || [];
  const ads = (snap && snap.ble && snap.ble.advertisements) || [];
  if(radios.length > 0){
    const scannerData = {};
    for(const r of radios) scannerData[r.source] = { name: r.display_name || r.name || r.source, devs: 0, radio: r };
    for(const ad of ads){
      const src = ad.source || "";
      if(!scannerData[src]) scannerData[src] = { name: src, devs: 0, radio: null };
      scannerData[src].devs++;
    }
    const tblWrap = el("div",{style:"overflow-x:auto"});
    tblWrap.appendChild(_receiverTable(ctx, _sid, {
      id: "monitor-receivers", kind: "now", ads, pad: "4px 6px", widths: ["15%", "35%", "14%", "16%", "20%"], gradeLabel: "Quality",
      rows: Object.entries(scannerData).map(([src, st]) => ({ src, name: st.name, devs: st.devs, radio: st.radio })),
    }));
    const scannerCard = el("div",{class:"card",style:"grid-column:1/-1"});
    scannerCard.appendChild(el("div",{style:"font-weight:700;margin-bottom:8px"},"Per-Receiver Breakdown"));
    scannerCard.appendChild(tblWrap);
    grid.appendChild(scannerCard);
  }

  // ── Advertisement Freshness ──
  if(ads.length > 0){
    let fresh = 0, stale = 0, old = 0;
    for(const ad of ads){
      const age = ad.age_s ?? 999;
      if(age < 10) fresh++;
      else if(age < 60) stale++;
      else old++;
    }
    const total = ads.length;
    const freshPct = Math.round((fresh/total)*100);
    const stalePct = Math.round((stale/total)*100);
    const oldPct = 100 - freshPct - stalePct;

    grid.appendChild(el("div",{class:"card"},[
      el("div",{style:"font-weight:700;margin-bottom:8px"},"Advertisement Freshness"),
      el("div",{style:"display:flex;height:18px;border-radius:4px;overflow:hidden;margin-bottom:8px"},[
        fresh > 0 ? el("div",{style:`width:${freshPct}%;background:var(--ps-accent-fill)`}) : null,
        stale > 0 ? el("div",{style:`width:${stalePct}%;background:#ffd54f`}) : null,
        old > 0 ? el("div",{style:`width:${oldPct}%;background:#ef5350`}) : null,
      ].filter(Boolean)),
      el("div",{style:"display:flex;gap:16px;font-size:12px"},[
        el("span",{}, [el("span",{style:"color:var(--ps-text-accent);font-weight:600"}, `${fresh}`), ` fresh (<10s)`]),
        el("span",{}, [el("span",{style:"color:var(--ps-text-gold);font-weight:600"}, `${stale}`), ` stale (10-60s)`]),
        el("span",{}, [el("span",{style:"color:#ef5350;font-weight:600"}, `${old}`), ` old (>60s)`]),
      ]),
    ]));
  }

  // ── Snapshot Summary ──
  if(snap){
    const objects = snap.objects || {};
    const roomCount = (snap.rooms_discovered || []).length;
    const recCount = (snap.receivers || []).length;
    const tags = snap.tags || [];
    const genAt = snap.generated_at || "\u2014";

    grid.appendChild(el("div",{class:"card"},[
      el("div",{style:"font-weight:700;margin-bottom:8px"},"Snapshot Summary"),
      el("div",{style:"display:flex;flex-wrap:wrap;gap:12px;font-size:12px"},[
        el("div",{}, [el("span",{class:"muted"},"Objects: "), el("span",{style:"font-weight:600"}, String(objects.summary?.total ?? 0))]),
        el("div",{}, [el("span",{class:"muted"},"Rooms: "), el("span",{style:"font-weight:600"}, String(roomCount))]),
        el("div",{}, [el("span",{class:"muted"},"Receivers: "), el("span",{style:"font-weight:600"}, String(recCount))]),
        el("div",{}, [el("span",{class:"muted"},"Tags: "), el("span",{style:"font-weight:600"}, String(tags.length))]),
      ]),
      el("div",{class:"muted",style:"font-size:11px;margin-top:6px"}, `Generated: ${genAt}`),
    ]));
  }

  // ── Session Info ──
  const uptimeMs = Date.now() - (ctx.state._sessionStart || Date.now());
  const uptimeMin = Math.floor(uptimeMs / 60000);
  const uptimeSec = Math.floor((uptimeMs % 60000) / 1000);
  grid.appendChild(el("div",{class:"card"},[
    el("div",{style:"font-weight:700;margin-bottom:8px"},"Session Info"),
    el("div",{style:"display:flex;flex-direction:column;gap:4px;font-size:12px"},[
      el("div",{}, [el("span",{class:"muted"},"Data mode: "), el("span",{style:"font-weight:600"}, ctx.state._dataModeKnown ? ctx.state.dataMode.toUpperCase() : "…")]),
      el("div",{}, [el("span",{class:"muted"},"Panel uptime: "), el("span",{style:"font-weight:600"}, `${uptimeMin}m ${uptimeSec}s`)]),
      el("div",{}, [el("span",{class:"muted"},"Events logged: "), el("span",{style:"font-weight:600"}, String((ctx.state._sessionEvents||[]).length))]),
    ]),
  ]));

  root.appendChild(grid);
  return root;
}


// ═══════════════════════════════════════════════════════════════════════════
// ZONES TAB
// ═══════════════════════════════════════════════════════════════════════════
function _zones(ctx, el){
  const snap = (ctx.state.live && ctx.state.live.snapshot) || null;
  const wrap = el("div",{});

  if(!snap){
    wrap.appendChild(el("div",{class:"card"},[
      el("div",{class:"muted"},"No snapshot available. Switch to Live or Sample mode to see zone data."),
    ]));
    return wrap;
  }

  const rooms = snap.rooms_discovered || [];
  const _isScanner = ctx.helpers.isScanner;
  const objects = ((snap.objects && snap.objects.list) || []).filter(o => !_isScanner(o));
  const model = ctx.state.model || {};
  const floors = (model.floors || []);
  const areas = (model.areas || []);

  // Build room → objects map (quiet mode filters unidentified)
  const _quietMode = !!(ctx.state.settings && ctx.state.settings.quiet_mode);
  const roomObjs = {};
  for(const r of rooms) roomObjs[r] = [];
  for(const o of objects){
    const r = o.room || "";
    if(!r) continue;
    if(_quietMode && !o.user_label && !o.identified && !(ctx.actions.followedHas && ctx.actions.followedHas(o.address || o.key || ""))) continue;
    if(roomObjs[r]) roomObjs[r].push(o);
    else roomObjs[r] = [o];
  }

  const occupied = Object.values(roomObjs).filter(v=>v.length>0).length;
  const empty = rooms.length - occupied;

  // KPI row
  wrap.appendChild(el("div",{class:"row",style:"gap:10px;flex-wrap:wrap;margin-bottom:16px"},[
    el("span",{class:"badge"}, `${rooms.length} rooms`),
    el("span",{class:"badge"}, `${occupied} occupied`),
    el("span",{class:"badge"}, `${empty} empty`),
    el("span",{class:"badge"}, `${HELD.totalCount(snap.objects, objects.length)} objects`),
    ctx.helpers.helpBtn ? ctx.helpers.helpBtn("zones") : null,
  ].filter(Boolean)));

  if(rooms.length === 0){
    wrap.appendChild(el("div",{class:"card"},[
      el("div",{class:"muted"},"No rooms discovered. Configure areas in Home Assistant."),
    ]));
    return wrap;
  }

  // Build floor→room mapping if floors exist
  const floorRooms = {};
  let hasFloors = false;
  if(floors.length > 0 && areas.length > 0){
    for(const f of floors) floorRooms[f.id] = { name: f.name || f.id, rooms: [] };
    floorRooms["_none"] = { name: "Unassigned", rooms: [] };
    for(const a of areas){
      const fid = a.floor_id || "_none";
      if(!floorRooms[fid]) floorRooms[fid] = { name: fid, rooms: [] };
      if(rooms.includes(a.name)) floorRooms[fid].rooms.push(a.name);
    }
    const assignedRooms = new Set(areas.map(a=>a.name));
    for(const r of rooms){
      if(!assignedRooms.has(r)) floorRooms["_none"].rooms.push(r);
    }
    hasFloors = Object.values(floorRooms).some(f => f.rooms.length > 0 && f.name !== "Unassigned");
  }

  // Render room card helper
  const renderRoomCard = (room) => {
    const objs = roomObjs[room] || [];
    const isOccupied = objs.length > 0;
    const rc = ctx.helpers.roomColor(room);
    const borderColor = isOccupied ? rc : "rgba(255,255,255,0.08)";

    const card = el("div",{class:"card",style:`border-left:4px solid ${borderColor};cursor:pointer`});
    card.addEventListener("click", (e)=>{
      if(e.target.closest("[data-obj-click]")) return;
      ctx.actions.showRoomDetail(room);
    });

    card.appendChild(el("div",{class:"row",style:"justify-content:space-between;align-items:center;margin-bottom:8px"},[
      el("div",{style:`font-weight:700;color:${isOccupied ? "#e2e8f0" : "#64748b"}`}, room),
      el("span",{class:"badge"+(isOccupied?"":" muted")}, `${objs.length}`),
    ]));

    if(objs.length > 0){
      const list = el("div",{style:"display:flex;flex-direction:column;gap:3px"});
      for(const o of objs.slice(0, 8)){
        const label = pickName(o, "Unknown");
        const rssiText = o.rssi != null ? ` (${o.rssi} dBm)` : "";
        const isFollowed = ctx.actions.followedHas && ctx.actions.followedHas(o.address || o.key);
        // data-obj: which object (its dBm changes every poll), so the focus finds the row again (dialog_keys.js).
        const objRow = el("div",{"data-obj-click":"1","data-obj":o.canonical_id || o.key || o.address || o.entity_id || "",style:"font-size:12px;cursor:pointer;padding:2px 4px;border-radius:3px;display:flex;align-items:center;gap:4px"});
        objRow.addEventListener("mouseenter", ()=>{ objRow.style.background = "rgba(255,255,255,0.06)"; });
        objRow.addEventListener("mouseleave", ()=>{ objRow.style.background = ""; });
        objRow.addEventListener("click", (e)=>{ e.stopPropagation(); ctx.actions.showObjectDetail(o); });
        if(isFollowed) objRow.appendChild(el("span",{style:"color:var(--ps-text-amber);font-size:10px;flex-shrink:0"},"\u25C9"));
        objRow.appendChild(el("span",{style:"color:var(--ps-text-soft)"}, label));
        objRow.appendChild(el("span",{class:"muted",style:"font-size:11px"}, rssiText));
        list.appendChild(objRow);
      }
      if(objs.length > 8) list.appendChild(el("div",{class:"muted",style:"font-size:11px;font-style:italic;padding-left:4px"}, `+${objs.length - 8} more`));
      card.appendChild(list);
    } else {
      card.appendChild(el("div",{class:"muted",style:"font-size:12px;font-style:italic"},"Empty"));
    }
    return card;
  };

  // Render with floor grouping or flat
  if(hasFloors){
    for(const [fid, fdata] of Object.entries(floorRooms)){
      if(fdata.rooms.length === 0) continue;
      const sorted = [...fdata.rooms].sort((a,b)=>(roomObjs[b]||[]).length - (roomObjs[a]||[]).length || a.localeCompare(b));
      wrap.appendChild(el("div",{style:"font-size:14px;font-weight:700;color:var(--ps-muted);margin:16px 0 8px;border-bottom:1px solid rgba(255,255,255,0.06);padding-bottom:4px"}, fdata.name));
      const grid = el("div",{class:"grid"});
      for(const room of sorted) grid.appendChild(renderRoomCard(room));
      wrap.appendChild(grid);
    }
  } else {
    const grid = el("div",{class:"grid"});
    const sortedRooms = Object.keys(roomObjs).sort((a,b)=>{
      const diff = (roomObjs[b]||[]).length - (roomObjs[a]||[]).length;
      return diff !== 0 ? diff : a.localeCompare(b);
    });
    for(const room of sortedRooms) grid.appendChild(renderRoomCard(room));
    wrap.appendChild(grid);
  }

  return wrap;
}


// ═══════════════════════════════════════════════════════════════════════════
// INSIGHTS TAB
// ═══════════════════════════════════════════════════════════════════════════
function _insights(ctx, el, _sid){
  const snap = (ctx.state.live && ctx.state.live.snapshot) || null;
  const wrap = el("div",{});

  if(!snap){
    wrap.appendChild(el("div",{class:"card"},[
      el("div",{class:"muted"},"No snapshot available. Switch to Live or Sample mode to see insights."),
    ]));
    return wrap;
  }

  const rooms = snap.rooms_discovered || [];
  const _quietMode = !!(ctx.state.settings && ctx.state.settings.quiet_mode);
  const _allObjects = (snap.objects && snap.objects.list) || [];
  const objects = _quietMode
    ? _allObjects.filter(o => o.user_label || o.identified || (ctx.actions.followedHas && ctx.actions.followedHas(o.address || o.key || "")))
    : _allObjects;
  const radios = (snap.ble && snap.ble.radios) || [];
  const ads = (snap.ble && snap.ble.advertisements) || [];
  const roomTagMap = ctx.state.roomTagMap || {};
  const maps = (ctx.state.maps && ctx.state.maps.list) || [];

  const grid = el("div",{class:"grid grid-wide"});

  // ── Room Occupancy bar chart ──
  const roomCounts = {};
  for(const o of objects){
    const r = o.room || "Unknown";
    roomCounts[r] = (roomCounts[r]||0) + 1;
  }
  // A big crowd's strangers the update leaves out (views/held_objects.js): counted as the list counted them
  // before, away (no room) and hidden in quiet mode like every stranger.
  const _heldN = !_quietMode && HELD.holdsOld(snap.objects) ? (Number(snap.objects.summary.held_shown) || 0) : 0;
  if(_heldN > 0) roomCounts["Unknown"] = (roomCounts["Unknown"]||0) + _heldN;
  const sortedRC = Object.entries(roomCounts).sort((a,b)=>b[1]-a[1]);
  const maxCount = sortedRC.length ? sortedRC[0][1] : 1;

  const occCard = el("div",{class:"card",style:"overflow:hidden;min-width:0"});
  occCard.appendChild(el("div",{style:"font-weight:700;margin-bottom:10px"},"Room Occupancy"));
  if(sortedRC.length === 0){
    occCard.appendChild(el("div",{class:"muted"},"No objects assigned to rooms."));
  } else {
    const bars = el("div",{style:"display:flex;flex-direction:column;gap:6px"});
    for(const [room, count] of sortedRC.slice(0, 12)){
      const pct = Math.round((count / maxCount) * 100);
      const rc = ctx.helpers.roomColor(room);
      const row = el("div",{style:"display:flex;align-items:center;gap:8px;cursor:pointer;padding:2px 0;border-radius:3px"});
      row.addEventListener("mouseenter", ()=>{ row.style.background = "rgba(255,255,255,0.04)"; });
      row.addEventListener("mouseleave", ()=>{ row.style.background = ""; });
      row.addEventListener("click", ()=>ctx.actions.showRoomDetail(room));
      row.appendChild(el("div",{style:"width:100px;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex-shrink:0"}, room));
      row.appendChild(el("div",{style:"flex:1;background:var(--ps-fern);border-radius:3px;height:14px;position:relative"}, [
        el("div",{style:`width:${pct}%;height:100%;background:${rc};border-radius:3px;min-width:2px`}),
      ]));
      row.appendChild(el("div",{style:"width:24px;text-align:right;font-size:12px;font-weight:600"}, String(count)));
      bars.appendChild(row);
    }
    occCard.appendChild(bars);
  }
  grid.appendChild(occCard);

  // ── Signal Quality per scanner ──
  const scannerTotals = {};
  for(const ad of ads){
    const src = ad.source || "unknown";
    scannerTotals[src] = (scannerTotals[src] || 0) + 1;
  }
  const sigCard = el("div",{class:"card",style:"overflow:hidden"});
  sigCard.appendChild(el("div",{style:"font-weight:700;margin-bottom:10px"},"Signal Quality"));
  if(Object.keys(scannerTotals).length === 0){
    sigCard.appendChild(el("div",{class:"muted"},"No receiver data available."));
  } else {
    sigCard.appendChild(_receiverTable(ctx, _sid, {
      id: "monitor-signal", kind: "totals", ads, pad: "4px 4px", widths: ["15%", "32%", "16%", "18%", "19%"], gradeLabel: "Grade",
      rows: Object.entries(scannerTotals).map(([src, total]) => {
        const radio = radios.find(r => r.source === src);
        return { src, name: (radio && (radio.display_name || radio.name)) || src, devs: total, radio };
      }),
    }));
  }
  grid.appendChild(sigCard);

  // ── Object Mobility ──
  // Accumulate rooms-seen across polls in session state
  if(!ctx.state._mobilityRooms) ctx.state._mobilityRooms = {};
  const _mobRooms = ctx.state._mobilityRooms;
  for(const obj of objects){
    const k = obj.key || obj.entity_id || "";
    if(!k || !obj.room) continue;
    if(!_mobRooms[k]) _mobRooms[k] = new Set();
    _mobRooms[k].add(obj.room);
  }
  const mobCard = el("div",{class:"card",style:"overflow:hidden;min-width:0"});
  mobCard.appendChild(el("div",{style:"font-weight:700;margin-bottom:10px"},"Object Mobility"));
  const topMobile = Object.entries(_mobRooms)
    .map(([t, rs])=>({t, n: rs.size, rooms: [...rs]}))
    .filter(x=>x.n > 1)
    .sort((a,b)=>b.n-a.n)
    .slice(0, 10);
  if(topMobile.length === 0){
    mobCard.appendChild(el("div",{class:"muted"},"No objects seen in multiple rooms yet. Data accumulates across polls — check back in a few minutes."));
  } else {
    const list = el("div",{style:"display:flex;flex-direction:column;gap:4px"});
    for(const x of topMobile){
      const obj = objects.find(o => o.key === x.t || o.entity_id === x.t);
      const row = el("div",{style:"font-size:12px;display:flex;justify-content:space-between;align-items:center;padding:3px 4px;border-radius:3px;gap:6px;" + (obj ? "cursor:pointer;" : "")});
      if(obj){
        row.addEventListener("mouseenter", ()=>{ row.style.background = "rgba(255,255,255,0.04)"; });
        row.addEventListener("mouseleave", ()=>{ row.style.background = ""; });
        row.addEventListener("click", ()=>ctx.actions.showObjectDetail(obj));
      }
      row.appendChild(el("span",{style:"overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0"}, obj ? (obj.best_name || obj.user_label || obj.name || x.t) : x.t));
      row.appendChild(el("span",{class:"badge",style:"flex-shrink:0",title:x.rooms.join(", ")}, `${x.n} rooms`));
      list.appendChild(row);
    }
    mobCard.appendChild(list);
  }
  grid.appendChild(mobCard);

  // ── Coverage Gaps ──
  const gapCard = el("div",{class:"card",style:"overflow:hidden;min-width:0"});
  gapCard.appendChild(el("div",{style:"font-weight:700;margin-bottom:10px"},"Coverage Gaps"));
  const gapItems = [];

  const emptyRooms = rooms.filter(r=>!(roomCounts[r]));
  if(emptyRooms.length > 0){
    const roomLinks = el("div",{style:"display:flex;flex-wrap:wrap;gap:4px;margin-top:4px"});
    for(const r of emptyRooms){
      const chip = el("span",{...ctx.helpers.asButton, style:"font-size:11px;color:var(--ps-text-gold);cursor:pointer;text-decoration:underline;text-decoration-style:dotted"}, r);
      chip.addEventListener("click", ()=>ctx.actions.showRoomDetail(r));
      roomLinks.appendChild(chip);
    }
    gapItems.push(el("div",{style:"font-size:12px;margin-bottom:6px"},[
      el("span",{style:"color:var(--ps-text-gold);font-weight:600"}, `${emptyRooms.length} empty room${emptyRooms.length>1?"s":""}:`),
      roomLinks,
    ]));
  }

  const mappedReceivers = new Set();
  for(const m of maps){
    for(const r of (m.receivers || [])) mappedReceivers.add(r.source || r.name || r.id);
  }
  const unmappedScanners = radios.filter(r=>!mappedReceivers.has(r.source) && !mappedReceivers.has(r.name));
  if(unmappedScanners.length > 0){
    const scanLinks = el("div",{style:"display:flex;flex-wrap:wrap;gap:4px;margin-top:4px"});
    for(const s of unmappedScanners){
      const chip = el("span",{...ctx.helpers.asButton, style:"font-size:11px;color:var(--ps-text-gold);cursor:pointer;text-decoration:underline;text-decoration-style:dotted"}, s.display_name||s.name||s.source);
      chip.addEventListener("click", ()=>ctx.actions.showScannerDetail(s));
      scanLinks.appendChild(chip);
    }
    gapItems.push(el("div",{style:"font-size:12px;margin-bottom:6px"},[
      el("span",{style:"color:var(--ps-text-gold);font-weight:600"}, `${unmappedScanners.length} receiver${unmappedScanners.length>1?"s":""} not on any map:`),
      scanLinks,
    ]));
  }

  if(gapItems.length === 0){
    gapCard.appendChild(el("div",{style:"font-size:12px;color:var(--ps-text-accent);font-weight:600"},"No coverage gaps detected."));
  } else {
    for(const item of gapItems) gapCard.appendChild(item);
  }
  grid.appendChild(gapCard);

  // ── Device Breakdown ──
  const summary = snap.objects && snap.objects.summary;
  const brkCard = el("div",{class:"card",style:"overflow:hidden;min-width:0"});
  brkCard.appendChild(el("div",{style:"font-weight:700;margin-bottom:10px"},"Device Breakdown"));
  if(!summary){
    brkCard.appendChild(el("div",{class:"muted"},"No object summary available."));
  } else {
    const tagged = objects.filter(o=>o.user_label).length;
    const identified = summary.identified || 0;
    const unidentified = summary.unidentified || 0;
    const total = summary.total || 0;

    const items = [
      { label: "Total", value: total, color: "#e2e8f0" },
      { label: "Identified", value: identified, color: "#52b788" },
      { label: "Unidentified", value: unidentified, color: unidentified > 0 ? "#ef5350" : "#52b788" },
      { label: "Tagged", value: tagged, color: "#5eead4" },
    ];
    const row = el("div",{style:"display:flex;gap:16px;flex-wrap:wrap"});
    for(const it of items){
      row.appendChild(el("div",{style:"text-align:center"},[
        el("div",{style:`font-size:24px;font-weight:800;color:${it.color}`}, String(it.value)),
        el("div",{class:"muted",style:"font-size:11px"}, it.label),
      ]));
    }
    brkCard.appendChild(row);
  }
  grid.appendChild(brkCard);

  // ── Dashboard Card Preview ──
  const dashCard = el("div",{class:"card",style:"overflow:hidden;min-width:0"});
  dashCard.appendChild(el("div",{style:"font-weight:700;margin-bottom:10px"},"Dashboard Card Preview"));
  dashCard.appendChild(el("div",{class:"muted",style:"font-size:11px;margin-bottom:10px"}, "What a Lovelace card could look like with your current data."));

  // Mini room grid
  const roomCells = Object.entries(roomCounts).sort((a,b)=>b[1]-a[1]).slice(0, 9);
  if(roomCells.length === 0){
    dashCard.appendChild(el("div",{class:"muted",style:"font-size:12px"},"No room data to preview."));
  } else {
    const cols = Math.min(3, roomCells.length);
    const miniGrid = el("div",{style:`display:grid;grid-template-columns:repeat(${cols},1fr);gap:6px;max-width:100%`});
    for(const [room, count] of roomCells){
      const rc = ctx.helpers.roomColor ? ctx.helpers.roomColor(room) : "#52b788";
      const cell = el("div",{style:`background:${ctx.helpers.roomColorAlpha(rc, "18")};border:1px solid ${ctx.helpers.roomColorAlpha(rc, "44")};border-radius:6px;padding:8px;text-align:center;overflow:hidden;min-width:0`},[
        el("div",{style:"font-size:11px;color:var(--ps-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap"}, room),
        el("div",{style:`font-size:20px;font-weight:800;color:${rc}`}, String(count)),
        el("div",{style:"display:flex;justify-content:center;gap:2px;margin-top:4px"},
          Array.from({length: Math.min(count, 5)}, ()=> el("span",{style:`width:6px;height:6px;border-radius:50%;background:${rc}`}))
        ),
      ]);
      miniGrid.appendChild(cell);
    }
    dashCard.appendChild(miniGrid);
  }
  grid.appendChild(dashCard);

  wrap.appendChild(grid);
  return wrap;
}


// ═══════════════════════════════════════════════════════════════════════════
// QUICK STATUS TAB
// ═══════════════════════════════════════════════════════════════════════════
// This tab was a partial copy of the Health page (its System and Discovery
// cards and the top problems, interface review 2026-10-30). Health has all
// of it and more, so the tab is now a line and a way there; the id stays so
// a remembered Monitor tab still lands here.
function _health(ctx, el){
  const open = () => {
    if (ctx.actions.showView) ctx.actions.showView("health");
    else { ctx.state.view = "health"; ctx.actions.renderRooms(); }
  };
  return el("div",{class:"card","data-monitor-quick":"",style:"display:flex;align-items:center;gap:10px;flex-wrap:wrap"},[
    el("span",{style:"font-size:13px;color:var(--ps-text-soft)"},
      "The quick status (version, what PadSpan found, problems found) is on the Health page, with the receiver health table."),
    el("button",{class:"btn inline","data-goto":"health",onclick:open},"Open Health"),
  ]);
}


// ═══════════════════════════════════════════════════════════════════════════
// DIAG EXPORT TAB (was "Diagnostics" in Manage)
// ═══════════════════════════════════════════════════════════════════════════
// Near a busy street the live snapshot holds thousands of objects and
// advertisements. Stringified whole on every Monitor render (every ~20 s), it
// froze the browser (issue #91). The export is built only when asked for, and
// its two long lists are cut to DIAG_LIST_CAP — every one of the person's own
// objects is kept, and the counts say what was left out.
const DIAG_LIST_CAP = 200;
// The person's own objects. Diagnostics' report lists only these.
export const _isMine = (o) => !!(o && (o.identified || o.user_label || o.kind === "private_ble"));

// This export and the Diagnostics report are made to be sent, so each hides IRKs.
export { hideIrks };
export function diagSnapshot(snap){
  if(!snap || typeof snap !== "object") return snap;
  const out = Object.assign({}, snap);
  const objs = snap.objects;
  if(objs && Array.isArray(objs.list) && objs.list.length > DIAG_LIST_CAP){
    const mine = objs.list.filter(_isMine);
    const rest = objs.list.filter(o => !_isMine(o)).slice(0, Math.max(0, DIAG_LIST_CAP - mine.length));
    out.objects = Object.assign({}, objs, { list: mine.concat(rest),
      trimmed: { total: objs.list.length, kept: mine.length + rest.length } });
  }
  const ble = snap.ble;
  if(ble && Array.isArray(ble.advertisements) && ble.advertisements.length > DIAG_LIST_CAP){
    out.ble = Object.assign({}, ble, { advertisements: ble.advertisements.slice(0, DIAG_LIST_CAP),
      trimmed: { total: ble.advertisements.length, kept: DIAG_LIST_CAP } });
  }
  return out;
}

function _diagExport(ctx, el){
  const build = ()=>{
    const payload = {
      ui: { version:ctx.state.version, buildId:ctx.state.buildId, view:ctx.state.view, dataMode:ctx.state.dataMode, timing:ctx.state.timing, wsCounts:ctx.state.wsCounts },
      backend: { versionInfo:ctx.state.versionInfo, status:ctx.state.status, roomTagMap:ctx.state.roomTagMap, liveSnapshot:diagSnapshot(ctx.state.live?.snapshot), liveSources:ctx.state.live?.sources, maps:ctx.state.maps?.list },
      autoDiagnostics: ctx.state.diag,
    };
    ctx.state._diagExportText = hideIrks(JSON.stringify(payload,null,2));
    ctx.state._diagExportAt = new Date().toLocaleTimeString();
    if (ctx.actions.telemetryEvent) ctx.actions.telemetryEvent("diag_export_built");
    return ctx.state._diagExportText;
  };
  let text = ctx.state._diagExportText || "";

  const ta = document.createElement("textarea");
  ta.className = "mono";
  ta.setAttribute("style","width:100%;height:420px;resize:vertical;white-space:pre;overflow:auto;");
  ta.readOnly = true;
  ta.value = text;
  ta.placeholder = "Press Build export to collect the diagnostics.";

  const stamp = el("div",{class:"muted",style:"font-size:11px"}, text ? `Built ${ctx.state._diagExportAt}` : "");
  const btnBuild = el("button",{class:"btn"},"Build export");
  btnBuild.addEventListener("click",()=>{
    text = build(); ta.value = text; stamp.textContent = `Built ${ctx.state._diagExportAt}`;
  });

  const selectAll = ()=>{ ta.focus(); ta.select(); };
  const btnSelect = el("button",{class:"btn"},"Select All");
  btnSelect.addEventListener("click",()=>{ selectAll(); ctx.toast("Selected. Press Ctrl/Cmd+C to copy."); });

  const btnCopy = el("button",{class:"btn"},"Copy");
  btnCopy.addEventListener("click", async()=>{
    if(!text){ text = build(); ta.value = text; stamp.textContent = `Built ${ctx.state._diagExportAt}`; }
    try { await navigator.clipboard.writeText(text); ctx.toast("Copied diagnostics."); return; } catch(e){}
    try {
      const tmp = document.createElement("textarea");
      tmp.value=text; tmp.setAttribute("readonly",""); tmp.style.position="fixed"; tmp.style.left="-9999px"; tmp.style.top="0";
      document.body.appendChild(tmp); tmp.focus(); tmp.select();
      const ok = document.execCommand && document.execCommand("copy");
      document.body.removeChild(tmp);
      if(ok){ ctx.toast("Copied diagnostics."); return; }
    } catch(e2){}
    selectAll(); ctx.toast("Copy blocked by browser. Press Ctrl/Cmd+C.", true);
  });

  const wrap = el("div",{class:"grid grid-wide"});
  const diagCard = el("div",{class:"card"});
  diagCard.appendChild(el("div",{style:"display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"},[
    el("div",{},[
      el("div",{style:"font-weight:700"},"Export for support"),
      el("div",{class:"muted"},"When something breaks, copy this and email it to hello@traks.ca, or attach it to a GitHub issue (issues are public: remove personal details first)."),
    ]),
    el("div",{style:"display:flex;gap:8px;align-items:center"},[btnBuild,btnSelect,btnCopy]),
  ]));
  diagCard.appendChild(stamp);
  diagCard.appendChild(ta);
  wrap.appendChild(diagCard);
  wrap.appendChild(el("div",{class:"card"},[
    el("div",{style:"font-weight:700"},"Install Verification"),
    el("div",{class:"muted"},"If UI/Backend versions differ, HA is serving an older install or cached JS."),
    el("div",{class:"mono"},`UI: v${ctx.state.version} • build ${ctx.state.buildId}`),
    el("div",{class:"mono"},`Backend: ${ctx.state.versionInfo?JSON.stringify(ctx.state.versionInfo):"unknown"}`),
    el("div",{class:"muted",style:"margin-top:8px"},"If backend version differs from UI, you likely have multiple installs. Remove duplicates and restart HA."),
  ]));
  return wrap;
}


// ═══════════════════════════════════════════════════════════════════════════
// DEBUG TAB
// ═══════════════════════════════════════════════════════════════════════════
function _debug(ctx, el){
  const pre = document.createElement("pre");
  pre.className = "mono";
  pre.setAttribute("style","max-height:520px;overflow:auto");
  // The live snapshot cut as in the export (diagSnapshot), and the export's
  // own text left out: whole, they froze the browser on a busy street.
  const _st = Object.assign({}, ctx.state, { _diagExportText: undefined,
    live: ctx.state.live ? Object.assign({}, ctx.state.live, { snapshot: diagSnapshot(ctx.state.live.snapshot) }) : ctx.state.live });
  pre.textContent = JSON.stringify(_st,(k,v)=>{ if(v instanceof Set) return Array.from(v); return v; },2);
  const card = el("div",{class:"card"},[
    el("div",{style:"font-weight:700"},"Debug (panel state)"),
    el("div",{class:"muted"},"Useful for UI-side issues (dead buttons, missing views)."),
  ]);
  card.appendChild(pre);
  return el("div",{},[card]);
}
