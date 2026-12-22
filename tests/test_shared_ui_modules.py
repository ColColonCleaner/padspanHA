"""The shared live-time and table modules for PadSpan's whole UI (T0389).

views/live_time.js: one age format (a copy rounded the seconds and wrote "7m 60s"), ages drawn as elements that
hold their moment, and one 1 s timer that counts them up between redraws. views/data_table.js: a default sort
order for each table, and headers that sort. tests/js/shared_ui_modules.mjs runs both.
"""
from __future__ import annotations

import json
import re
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


@pytest.mark.parametrize("prefix", ["format:", "live:", "moment:", "sort:", "table:", "ask:", "calpoints:", "marks:",
                                    "readings:", "keep:", "hostsort:"])
def test_the_harness_covers_each_part(run, prefix) -> None:
    got = {k: v for k, v in run["cases"].items() if k.startswith(prefix)}
    assert got, f"no {prefix} case ran: {sorted(run['cases'])}"
    bad = [f for f in run["failures"] if f["name"].startswith(prefix)]
    assert all(got.values()) and not bad, json.dumps(bad[:4], indent=2, ensure_ascii=False)


def test_every_case_passes(run) -> None:
    assert not run["failures"], json.dumps(run["failures"][:6], indent=2, ensure_ascii=False)


def test_the_panel_starts_one_timer_and_stamps_each_snapshot() -> None:
    """tests/js/panel_poll.mjs lifts the panel's methods from panel.js and runs them (T0389): connectedCallback starts
    the age ticker on the shadow root, alive while the panel is on the page; each fetched snapshot, live or the demo
    house's, carries the browser's time at arrival; the device dialog lists its sources strongest first. A ticker
    that never stops, or the sources in another order, fails its case."""
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "panel_poll.mjs"), str(_WWW).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    cases = json.loads(lines[-1])["cases"]
    names = ("the panel starts the age ticker on its shadow root, alive while on the page",
             "a live snapshot carries the browser's time at arrival", "the demo house's snapshot carries it too",
             "the device dialog lists its sources strongest first", "a source with no RSSI goes last")
    assert all(cases.get(n) == "ok" for n in names), {n: cases.get(n) for n in names}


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
    """The grouping runs in node (the calpoints: cases: copies of one device are one row, with its newest time,
    receivers and stored label). Here only that Calibration's points list takes it, on the shared table, names a row
    by nameOfKey and counts its age live, and no longer shows "?" for a point in metres only (T0389)."""
    src = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert "CP.groupCalPoints(" in src and 'id: "calibration-points"' in src
    assert "nameOfKey(ctx, r.key, CP.storedLabel(r))" in src and "LT.liveAge(" in src
    assert 'pt.map_id || "?"' not in src, "a point in metres only shows ? again"


def test_a_pinned_beacon_has_one_colour_on_every_map() -> None:
    """The rule runs in node (the marks: cases): only a fabric pin is pinned, and pinned takes the pin colour. Here
    only which pages take it from views/map_marks.js, so a page cannot keep a colour or a "pinned" test of its own:
    Beacon Tune once read a plan placement as a pin (T0389)."""
    cal = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert "isPinnedIn(ctx.state.model, bk.key)" in cal and "beaconFill({" in cal
    # An unpin deletes the key (delete ...beacon_positions_m[bk.key]); any other read of it is a pin test of its own.
    assert not re.findall(r"(?<!delete ctx\.state\.model\.)beacon_positions_m\[bk\.key\]", cal), \
        "Calibration tests a pin itself again"
    for page in ("maps.js", "overview.js", "live_aboard_tracked.js", "iso_lights.js"):
        assert "PIN_FILL" in (_WWW / "views" / page).read_text(encoding="utf-8"), f"{page} keeps a pin colour of its own"


def test_beacon_tune_gives_one_rssi_for_a_device_and_keeps_it_live() -> None:
    """The beacon card and the bar above the map gave two RSSI values for one device: the bar read the tab's first
    snapshot (T0389). Both read the current poll now, and each poll rewrites both in place through the panel's
    state._liveParts hook, with no rebuild of a control. The bar's room is the placed spot's, and says so."""
    # Run: tests/js/beacon_tune_lists.mjs draws Beacon Tune with a beacon selected, gives a new poll, and the bar and
    # the card both show its RSSI; tests/js/panel_poll.mjs runs the poll that calls the tab's state._liveParts.
    if shutil.which("node") is None:
        pytest.skip("node is not installed")
    runs = {}
    for name, arg in (("beacon_tune_lists.mjs", _ROOT), ("panel_poll.mjs", _WWW)):
        res = subprocess.run([shutil.which("node"), str(_ROOT / "tests" / "js" / name), str(arg).replace("\\", "/")],
                             capture_output=True, text=True, encoding="utf-8", timeout=120)
        lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
        assert lines, res.stderr[-3000:]
        runs[name] = json.loads(lines[-1])["cases"]
    rssi = {k: v for k, v in runs["beacon_tune_lists.mjs"].items() if "RSSI" in k or "live values" in k}
    assert len(rssi) == 4 and all(v == "ok" for v in rssi.values()), rssi
    live = {k: v for k, v in runs["panel_poll.mjs"].items() if "live value" in k}
    assert len(live) == 3 and all(v == "ok" for v in live.values()), live
    # The words, and one mark each for the bar's RSSI, the card's RSSI and the card's age.
    cal = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert cal.count('bk.key, "rssi")') == 2 and cal.count('bk.key, "seen")') == 1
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


def test_each_collection_list_stands_strongest_first() -> None:
    """The order runs in node (the readings: cases). Here only that Pin & Listen's three lists of a collection's
    receivers (the list when it starts, the live one, and Collection complete) take it, and none sorts or leaves
    the order alone by itself: Collection complete stood in the order the receivers first answered (T0389)."""
    cal = (_WWW / "views" / "calibration.js").read_text(encoding="utf-8")
    assert cal.count("RD.strongestFirst(cs.readings)") == 3
    # The save panel counts the samples and builds the saved point from its own entries; no row loop may.
    assert not re.search(r"for \(const \[src, rd\] of (Object\.entries\(cs\.readings|readingsEntries)", cal), \
        "a collection list draws the readings in their own order again"


def test_every_2d_map_zooms_to_the_one_limit() -> None:
    """ "let me zoom in more on the maps" (T0389). The shared pan and zoom runs in node and stops at 20x
    (tests/test_beacon_tune_touch.py test_the_zoom_goes_to_twenty_times, through tests/js/pan_zoom_touch.mjs). Here
    only which other maps take that limit from views/pan_zoom.js, so none keeps a limit of its own."""
    for page in ("lights_map.js", "plan_viewer.js", "purelive.js", "plan_measure.js"):
        assert "PZ.MAX_SCALE" in (_WWW / "views" / page).read_text(encoding="utf-8"), f"{page} keeps a zoom limit of its own"


def test_the_live_floor_keeps_its_view_across_a_redraw() -> None:
    """'The pan/zoom of the view should not be affected by data loads.' (T0389). tests/js/purelive_kept_view.mjs
    mounts purelive.js on the stand-in page, flies the camera, then mounts it again in a new container, as the
    panel's full redraw does: the new mount draws the kept view at once. A viewport that starts from the whole map,
    or a mount that does not draw the kept view, fails the redraw case."""
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "purelive_kept_view.mjs"), str(_WWW).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    out = json.loads(lines[-1])
    assert len(out["cases"]) == 4 and not out["failures"], out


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


def test_the_bluetooth_page_uses_the_one_format_and_live_ages() -> None:
    bt = (_WWW / "views" / "bluetooth.js").read_text(encoding="utf-8")
    assert "btAgo" not in bt and "const fmtAgo = LT.formatAge;" in bt and "const ageText = LT.formatAge;" in bt
    assert bt.count("LT.liveAgeOf(ctx, a.age_s)") == 3
    assert 'LT.liveAge(hold.at, t("Listening… {age}"))' in bt
    assert "since Start:" not in bt
