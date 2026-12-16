"""The shared live-time and table modules for PadSpan's whole UI (T0389).

views/live_time.js: one age format (a copy rounded the seconds and wrote "7m 60s"), ages drawn as elements that
hold their moment, and one 1 s timer that counts them up between redraws. views/data_table.js: a default sort
order for each table, and headers that sort. tests/js/shared_ui_modules.mjs runs both.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "shared_ui_modules.mjs"), str(_ROOT)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


@pytest.mark.parametrize("prefix", ["format:", "live:", "moment:", "sort:", "table:", "ask:", "calpoints:"])
def test_the_harness_covers_each_part(run, prefix) -> None:
    got = {k: v for k, v in run["cases"].items() if k.startswith(prefix)}
    assert got, f"no {prefix} case ran: {sorted(run['cases'])}"
    bad = [f for f in run["failures"] if f["name"].startswith(prefix)]
    assert all(got.values()) and not bad, json.dumps(bad[:4], indent=2, ensure_ascii=False)


def test_every_case_passes(run) -> None:
    assert not run["failures"], json.dumps(run["failures"][:6], indent=2, ensure_ascii=False)


def test_the_panel_starts_one_timer_and_stamps_each_snapshot() -> None:
    panel = (_WWW / "panel.js").read_text(encoding="utf-8")
    assert "m.startTicker(this.shadowRoot, () => this.isConnected)" in panel
    assert panel.count("snap._receivedAt = Date.now();") == 2
    # The device dialog: its sources strongest first, and its ages live.
    assert 'id: "object-detail-sources"' in panel and 'defaultSort: { key: "rssi", dir: "desc" }' in panel


def test_the_manage_page_keeps_none_of_the_old_paradigms() -> None:
    # The pilot page (T0389 Plan): its tables, ages and questions all go through the shared modules.
    src = (_WWW / "views" / "manage.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src, "a hand-built table: use DT.sortableTable or DT.keyValue"
    import re
    code = re.sub(r"(?m)^\s*//.*$|\s//[^\n\"'`]*$", "", src)   # comments may name a dialog, such as "an alert (no email)"
    assert not re.search(r"(?<![\w.])(?:confirm|prompt|alert)\s*\(", code), "a browser dialog: use ask() from views/ask.js"
    assert 't("Yes")' not in src and 't("Yes, delete")' not in src, "a hand-made Yes/No form: use ask()"
    assert "const _ago" not in src and 't("{n}s ago"' not in src, "an own age format: use views/live_time.js"
    assert src.count("DT.sortableTable(") == 8 and src.count("DT.keyValue(") == 1


def test_the_overview_page_sorts_each_table_and_counts_its_ages() -> None:
    src = (_WWW / "views" / "overview.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src, "a hand-built table: use DT.sortableTable or DT.keyValue"
    assert "const fmtAgo" not in src and 't("{n}h ago"' not in src, "an own age format: use views/live_time.js"
    assert src.count("DT.sortableTable(") == 4
    # The device list: newest first, live ages, and its groups formed again after each sort.
    assert 'id: "overview-objects"' in src and 'defaultSort: { key: "seen", dir: "asc" }' in src
    assert 'LT.liveAgeOf(ctx, o.age_s, t("{age} ago", { age: "{age}" }))' in src
    assert "_listGroups = groupRows(el, sorted, tb," in src


def test_the_calibration_points_list_groups_a_devices_copies_and_names_it() -> None:
    # Calibration's points list (T0389): one row for each pinned device, named by nameOfKey, in a sortable table,
    # with its room and floor where the old rows said "?" for a point in metres only, and a live age.
    src = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert "const ptRows = CP.groupCalPoints(pts);" in src and 'id: "calibration-points"' in src
    assert "return nameOfKey(ctx, r.key, CP.storedLabel(r));" in src
    assert 'pt.map_id || "?"' not in src and "collected_at?.slice(0, 10)" not in src
    assert 'LT.liveAge(newestOf(r), t("{age} ago", { age: "{age}" }))' in src
    assert "await _unpinBeacon(ctx, r.key);" in src


def test_a_pinned_beacon_has_one_colour_on_every_map() -> None:
    # views/map_marks.js holds the pin colour; Mapping → Layout and Calibration → Beacon Tune both draw with it, so a
    # pinned beacon reads the same on both maps, and an unpinned one on Beacon Tune does not look pinned (T0389).
    marks = (_WWW / "views" / "map_marks.js").read_text(encoding="utf-8")
    assert 'export const PIN_FILL = "#e879f9";' in marks
    cal = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    maps = (_WWW / "views" / "maps.js").read_text(encoding="utf-8")
    assert "const fillColor = isPinned ? PIN_FILL :" in cal
    assert "ctx.state.model.beacon_positions_m[bk.key]" in cal
    assert "background:${moved ? MOVED_FILL : PIN_FILL};" in maps


def test_beacon_tune_gives_one_rssi_for_a_device_and_keeps_it_live() -> None:
    """The beacon card and the bar above the map gave two RSSI values for one device: the bar read the tab's first
    snapshot (T0389). Both read the current poll now, and each poll rewrites both in place through the panel's
    state._liveParts hook, with no rebuild of a control. The bar's room is the placed spot's, and says so."""
    panel = (_WWW / "panel.js").read_text(encoding="utf-8")
    assert "const _lp = this.state._liveParts;" in panel
    assert "if (_lp && _lp.view === this.state.view && typeof _lp.update === \"function\")" in panel
    cal = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert 'ctx.state._liveParts = { view: "calibration", update: () => {' in cal
    assert cal.count('bk.key, "rssi")') == 2 and cal.count('bk.key, "seen")') == 1
    assert "const obj = (((ctx.state.live && ctx.state.live.snapshot) || snap)?.objects?.list || []).find(o => o.key === bk.key);" in cal
    assert 't("Placed in: {room}"' in cal and 't("Heard in this room now")' in cal
    assert 'addMetric(t("Seen:"), t("{n}s ago"' not in cal


def test_the_calibration_page_keeps_none_of_the_old_paradigms() -> None:
    # Calibration (views/calibration.js): its tables, ages and questions go through the shared modules (T0389).
    import re
    src = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src and 'createElement("table")' not in src, "a hand-built table: use DT.sortableTable"
    code = re.sub(r"(?m)^\s*//.*$|\s//[^\n\"'`]*$", "", src)
    assert not re.search(r"(?<![\w.])(?:confirm|prompt|alert)\s*\(", code), "a browser dialog: use ask() from views/ask.js"
    assert 't("Yes")' not in src, "a hand-made Yes/No form: use ask()"
    assert 't("{n}s ago"' not in src and 't("{n}m ago"' not in src, "an own age format: use views/live_time.js"
    for table_id in ("calibration-path-loss", "calibration-receiver-coverage", "calibration-anchor-drift",
                     "calibration-error-matrix", "calibration-points"):
        assert f'id: "{table_id}"' in src, table_id
    # The points list: the newest point's age counts up, and its local time is the cell's tooltip.
    assert "title: new Date(newestOf(r)).toLocaleString()" in src and "LT.liveAge(newestOf(r)" in src


def test_the_bluetooth_page_keeps_none_of_the_old_paradigms() -> None:
    # The Bluetooth page (views/bluetooth.js): its data tables and its questions go through the shared modules
    # (T0389). The chip comparison is a fixed reference list in its chosen order: the shared table with no sortable
    # column.
    import re
    src = (_WWW / "views" / "bluetooth.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src, "a hand-built table: use DT.sortableTable"
    assert "<table" not in src and 'id: "bluetooth-chips"' in src and "Max scan duty" in src
    code = re.sub(r"(?m)^\s*//.*$|\s//[^\n\"'`]*$", "", src)
    assert not re.search(r"(?<![\w.])(?:confirm|prompt|alert)\s*\(", code), "a browser dialog: use ask() from views/ask.js"
    for table_id in ("bluetooth-irk-devices", "bluetooth-receiver-hears", "bluetooth-irk-keys"):
        assert f'id: "{table_id}"' in src, table_id
    assert 'id: "bluetooth-receiver-hears",\n      rows: adRows, row: adRow, defaultSort: { key: "signal", dir: "desc" },' in src


def test_the_mapping_page_asks_in_the_panel_dialog() -> None:
    # Mapping (views/maps.js): every question goes through ask() (T0389). A handler that reads e.currentTarget takes it
    # before the question, because an event's currentTarget is null once the handler awaits.
    import re
    src = (_WWW / "views" / "maps.js").read_text(encoding="utf-8")
    code = re.sub(r"(?m)^\s*//.*$|\s//[^\n\"'`]*$", "", src)
    assert not re.search(r"(?<![\w.])(?:confirm|prompt|alert)\s*\(", code), "a browser dialog: use ask() from views/ask.js"
    for m in re.finditer(r"await ask\(ctx,", src):
        later = src[m.end(): m.end() + 900]
        cut = later.find("onclick")
        assert "e.currentTarget" not in (later if cut < 0 else later[:cut]), src[m.start() - 200: m.end() + 200]
    assert 'id: "maps-stack-rooms"' in src


def test_the_settings_page_keeps_none_of_the_old_paradigms() -> None:
    # Settings (views/settings.js): its IRK table and its questions, prompts and message go through the shared
    # modules (T0389). A browser prompt answered null for Cancel, and askText does too.
    import re
    src = (_WWW / "views" / "settings.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src, "a hand-built table: use DT.sortableTable"
    code = re.sub(r"(?m)^\s*//.*$|\s//[^\n\"'`]*$", "", src)
    assert not re.search(r"(?<![\w.])(?:confirm|prompt|alert)\s*\(", code), "a browser dialog: use views/ask.js"
    assert 'id: "settings-irk-keys"' in src and src.count("await askText(ctx,") == 3 and "await tell(ctx," in src


@pytest.mark.parametrize("page", ["overview", "health", "devices", "objects", "traceback", "calibration_walk", "c4local", "guests",
                                  "phone_card", "screens_card", "qa", "tester_signup", "vacuum_import",
                                  "robovac_setup", "robovac_card", "robovac_works", "robovac_own", "robovac_atlas"])
def test_these_pages_ask_in_the_panel_dialog(page) -> None:
    # Each question, text prompt and message on these pages goes through views/ask.js (T0389). Each of them renders
    # with the panel's context, so ctx.actions.openModal is there.
    import re
    src = (_WWW / "views" / f"{page}.js").read_text(encoding="utf-8")
    code = re.sub(r"(?m)^\s*//.*$|\s//[^\n\"'`]*$", "", src)
    assert not re.search(r"(?<![\w.])(?:confirm|prompt|alert)\s*\(", code), "a browser dialog: use views/ask.js"
    # The robot setup asks through its card's kit.ask, which opens the box over the page where the host gives no ask.
    assert "await import(`./ask.js" in src or (page == "robovac_setup" and "await kit.ask(" in src)


@pytest.mark.parametrize("page", ["wled_advanced", "wled_tab_backup", "wled_tab_leds", "wled_tab_look", "wled_tab_presets",
                                  "wled_tab_settings", "wled_tab_sync"])
def test_the_wled_workbench_asks_in_the_box_over_the_page(page) -> None:
    # The WLED workbench runs in the Lights popover with no panel dialog: views/ask.js opens its box over the page
    # (overlayAsk), the same box as the unlock and the alarm's code (T0389).
    import re
    src = (_WWW / "views" / f"{page}.js").read_text(encoding="utf-8")
    code = re.sub(r"(?m)^\s*//.*$|\s//[^\n\"'`]*$", "", src)
    assert not re.search(r"(?<![\w.])(?:confirm|prompt|alert)\s*\(", code), "a browser dialog: use views/ask.js"
    assert "await import(`./ask.js${_q}`)" in src


def test_the_unlock_and_the_alarm_ask_in_the_one_box() -> None:
    lm = (_WWW / "views" / "lights_map.js").read_text(encoding="utf-8")
    fn = lm[lm.index("export function confirmAsk("):]
    fn = fn[:fn.index("\n}\n")]
    assert "return ASK.overlayAsk({ title: question, yes: yesLabel," in fn and "createElement" not in fn
    assert 'need: true } : null });' in fn


def test_every_2d_map_zooms_to_the_one_limit() -> None:
    # "let me zoom in more on the maps" (T0389): each 2D map takes its limit from views/pan_zoom.js MAX_SCALE, 20x,
    # and a + press steps by its ZOOM_STEP (the measure tool doubles, so 20x is 5 presses).
    pz = (_WWW / "views" / "pan_zoom.js").read_text(encoding="utf-8")
    assert "export const MIN_SCALE = 0.3, MAX_SCALE = 20;" in pz and "export const ZOOM_STEP = 1.2;" in pz
    lm = (_WWW / "views" / "lights_map.js").read_text(encoding="utf-8")
    assert "max = PZ.MAX_SCALE){" in lm and "Math.min(PZ.MAX_SCALE, Math.round((view.zoom * PZ.ZOOM_STEP) * 100) / 100)" in lm
    assert "Math.min(PZ.MAX_SCALE, zoom * delta)" in (_WWW / "views" / "plan_viewer.js").read_text(encoding="utf-8")
    assert "const MAX_SCALE = PZ.MAX_SCALE;" in (_WWW / "views" / "purelive.js").read_text(encoding="utf-8")
    pm = (_WWW / "views" / "plan_measure.js").read_text(encoding="utf-8")
    assert "export const ZOOM_MAX = PZ.MAX_SCALE;" in pm and "zoomTo(Math.min(ZOOM_MAX, z * 2))" in pm


def test_the_live_floor_keeps_its_view_across_a_redraw() -> None:
    # "The pan/zoom of the view should not be affected by data loads." (T0389). A full redraw of the panel detaches
    # the live floor's container, and render() mounts its viewport again: the view starts from the one kept at module
    # level, which each move writes, so only a reset or a page reload returns it to the whole map.
    src = (_WWW / "views" / "purelive.js").read_text(encoding="utf-8")
    assert "let _keptView = { scale: 1, tx: 0, ty: 0 };" in src
    assert "const stateRef = useRef({ ..._keptView," in src
    assert "_keptView = { scale: s.scale, tx: s.tx, ty: s.ty };" in src
    assert "useEffect(() => { if (_keptView.scale !== 1 || _keptView.tx || _keptView.ty) paint(); }, []);" in src


def test_tag_is_a_noun_and_the_label_words_are_the_verbs() -> None:
    # "Tag" named both a thing (a BLE tag) and an act (give a device a label), T0389. The act takes the label words of
    # the dialogs: Add label, Relabel, Save label, Remove label; a column of labels is "Label". "Tag" stays a noun: the
    # Follow page's name for a tag with no name.
    import re
    srcs = {p.relative_to(_WWW).as_posix(): p.read_text(encoding="utf-8")
            for p in list((_WWW / "views").glob("*.js")) + [_WWW / "panel.js"]}
    tags = {f: len(re.findall(r't\("Tag"\)', s)) for f, s in srcs.items()}
    assert {f: n for f, n in tags.items() if n} == {"views/follow.js": 2}, tags
    # No words the panel shows name the old act, the help and the training texts included.
    srcs["help_content.js"] = (_WWW / "help_content.js").read_text(encoding="utf-8")
    texts = [m for s in srcs.values() for m in re.findall(r'\bt\("((?:[^"\\]|\\.)*)"', s)]
    old = [w for w in texts if re.search(r"\bUntag|press Tag\b|Relabel or Rename|Update label", w)]
    assert not old, old[:5]


def test_the_objects_page_sorts_its_list_and_counts_its_ages() -> None:
    # Objects (views/objects.js): its device list is the shared sortable table, newest first, as Overview's, with
    # its groups formed again after each fill; its ages count up, and it keeps no age format of its own (T0389).
    src = (_WWW / "views" / "objects.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src and "const fmtAgo" not in src
    assert 'id: "objects-list"' in src and 'defaultSort: { key: "seen", dir: "asc" }' in src
    assert "_objGroups = groupRows(el, sorted, tb, {" in src
    assert "LT.liveAgeOf(ctx, o.age_s)" in src and "LT.formatAge(ageS)" in src


def test_the_receivers_page_sorts_with_the_shared_table() -> None:
    # Receivers (views/receivers.js): its own header buttons sorted through ctx.state and a page redraw for each
    # click. The shared sortable table sorts in place and keeps the order until the page reloads, and the last-heard
    # age counts up (T0389).
    src = (_WWW / "views" / "receivers.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src and "agoText" not in src and "st.sort" not in src and "rx-sort" not in src
    assert 'id: "receivers"' in src and 'defaultSort: { key: "name", dir: "asc" }' in src
    assert 'LT.liveAgeOf(ctx, r.lastHeardS, t("{age} ago", { age: "{age}" }))' in src
    assert "rx-sort" not in (_WWW / "styles.css").read_text(encoding="utf-8")


def test_the_panel_dialog_tells_its_opener_about_each_close() -> None:
    panel = (_WWW / "panel.js").read_text(encoding="utf-8")
    assert 'openModal: (title, bodyNode, subtitle="", onClose=null)=>this._openModal(title, bodyNode, subtitle, onClose),' in panel
    assert panel.count("if(this._modalOnClose){ const f = this._modalOnClose; this._modalOnClose = null;") == 2


def test_the_bluetooth_page_uses_the_one_format_and_live_ages() -> None:
    bt = (_WWW / "views" / "bluetooth.js").read_text(encoding="utf-8")
    assert "btAgo" not in bt and "const fmtAgo = LT.formatAge;" in bt and "const ageText = LT.formatAge;" in bt
    assert bt.count("LT.liveAgeOf(ctx, a.age_s)") == 3
    assert 'LT.liveAge(hold.at, t("Listening… {age}"))' in bt
    assert "since Start:" not in bt
