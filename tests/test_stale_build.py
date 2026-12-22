# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""A panel left open through an update ran the old UI against the new
backend until someone reloaded it (a wall screen, for days). The panel
compares its build with the backend's on every full refresh."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

_PANEL = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "panel.js"
# The one copy of the rules both pages use (panel.js and lights_panel.js import it).
_WALL_MODE = _PANEL.parent / "views" / "wall_mode.js"
_NODE = shutil.which("node")


def _action(page, backend, kiosk, reloaded_for, page_asset=None, backend_asset=None):
    if _NODE is None:
        pytest.skip("node is not installed")
    assets = "" if page_asset is None else f", {json.dumps(page_asset)}, {json.dumps(backend_asset)}"
    js = _fn(_WALL_MODE, "staleBuildAction") + f"\nconsole.log(JSON.stringify(staleBuildAction({json.dumps(page)}, {json.dumps(backend)}, {json.dumps(kiosk)}, {json.dumps(reloaded_for)}{assets})));"
    res = subprocess.run([_NODE, "-e", js], capture_output=True, text=True, encoding="utf-8", timeout=30)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


OLD, NEW = "20261012T010000Z", "20261013T043232Z"


def test_same_build_or_no_backend_build_does_nothing():
    assert _action(NEW, NEW, True, "") is None
    assert _action(NEW, "", True, "") is None


def test_an_update_shows_and_a_kiosk_screen_reloads_once():
    assert _action(OLD, NEW, False, "") == {"newer": True, "reload": False}
    assert _action(OLD, NEW, True, "") == {"newer": True, "reload": True}
    assert _action(OLD, NEW, True, NEW) == {"newer": True, "reload": False}   # reloaded once already


def test_new_files_of_the_same_release_show_and_a_kiosk_screen_reloads_once():
    """A fork commit keeps the release id and moves only the files' digest (build_info.ASSET_ID, T0389)."""
    a, b = f"{NEW}-aaaaaaaaaa", f"{NEW}-bbbbbbbbbb"
    assert _action(NEW, NEW, False, "", a, b) == {"newer": True, "files": True, "reload": False}
    assert _action(NEW, NEW, True, "", a, b) == {"newer": True, "files": True, "reload": True}
    assert _action(NEW, NEW, True, b, a, b) == {"newer": True, "files": True, "reload": False}   # reloaded once already
    assert _action(NEW, NEW, True, "", a, a) is None
    assert _action(NEW, NEW, True, "", "", b) is None     # a page loaded with no digest compares the release only
    assert _action(OLD, NEW, True, "", a, b) == {"newer": True, "reload": True}   # a new release decides as before


def test_a_page_newer_than_the_backend_never_reloads():
    """Files updated by HACS before HA restarts: a reload loads the same
    new page, so reloading would loop."""
    assert _action(NEW, OLD, True, "") == {"newer": False, "reload": False}


def _harness(name: str) -> dict:
    """A node harness over the shipped panel.js (T0389): its cases by name."""
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / name), str(_PANEL.parent).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    return json.loads(lines[-1])["cases"]


def _ran(cases: dict, *names: str) -> None:
    for name in names:
        assert cases.get(name) == "ok", (name, cases.get(name))


def test_the_check_runs_on_every_full_refresh():
    """tests/js/check_build.mjs lifts _refreshAll: each full refresh checks the build once, after reading the version.
    Without the call, it fails."""
    s = _PANEL.read_text(encoding="utf-8")
    assert '<div id="staleBuild" class="stale-build hidden"></div>' in s
    _ran(_harness("check_build.mjs"), "refresh: each full refresh checks the build once, after reading the version")


def test_a_screen_that_never_refreshes_still_checks_every_ten_minutes():
    """tests/js/panel_poll.mjs runs the poll: it reads the version and checks the build once ten minutes have passed
    since the last read, and not before. Without the check in the poll, it fails."""
    _ran(_harness("panel_poll.mjs"), "the poll checks the build ten minutes after the last version read, and not before")


# ── The Atlas panel and wall screens (2026-10-19) ────────────────────────────
# A wall left on the sidebar Atlas through 0.38.105 -> 0.38.144 kept running
# the 0.38.105 Atlas: lights_panel.js had no build check at all. And the main
# panel only reloaded itself with ?kiosk=1, which a Chrome --kiosk wall
# screen does not carry.

_ATLAS = _PANEL.parent / "lights_panel.js"


def _fn(path: Path, name: str) -> str:
    """The function `name` in `path`, as a plain function node can run with -e."""
    src = path.read_text(encoding="utf-8")
    return re.search(rf"^export function {name}\(.*?^}}", src, re.S | re.M).group(0).removeprefix("export ")


_SHARED = ("staleBuildAction", "wallScreen", "untouchedFor", "screenKind", "reloadOutcome")


def _uses_the_one_copy(page: Path) -> None:
    """`page` imports every shared rule from views/wall_mode.js and keeps no copy of its own."""
    src = page.read_text(encoding="utf-8")
    m = re.search(r"^const \{([^}]*)\} =\n  await import\(`\./views/wall_mode\.js", src.replace("\r\n", "\n"), re.M)
    assert m, f"{page.name} does not import views/wall_mode.js"
    names = {n.strip() for n in m.group(1).split(",")}
    for name in _SHARED:
        assert name in names, f"{page.name} does not import {name} from views/wall_mode.js"
        assert not re.search(rf"^\s*function {name}\(", src, re.M), f"{page.name} has its own copy of {name}"


def test_the_atlas_has_the_same_build_check():
    for page in (_PANEL, _ATLAS):
        _uses_the_one_copy(page)
    atlas = _ATLAS.read_text(encoding="utf-8")
    assert 'type:"padspan_ha/version"' in atlas
    assert "const wall = kiosk || (wallScreen(false) && untouchedFor(120000));" in atlas
    assert "staleBuildAction(BUILD_ID, be, wall, reloadedFor, PAGE_ASSET !== BUILD_ID ? PAGE_ASSET : \"\", beAsset)" in atlas
    assert 'sessionStorage.setItem("padspan_reloaded_for", act.files ? beAsset : be)' in atlas, \
        "a reload must be remembered, or it can loop"


def test_the_main_panel_treats_a_full_screen_window_as_a_wall():
    # ?kiosk=1 reloads at once; a full-screen window only after two idle minutes,
    # as it may be a tablet in use, or a desktop at F11, with unsaved work.
    # tests/js/check_build.mjs runs _checkBuild (T0389); a full-screen window never taken as a wall fails it.
    _ran(_harness("check_build.mjs"), "wall: ?kiosk=1 reloads onto the new build at once",
         "wall: a full-screen window reloads after two untouched minutes",
         "wall: a full-screen window in use shows the bar and does not reload", "wall: a normal window shows the bar only",
         "same build: no bar, no reload")


@pytest.mark.parametrize("kiosk,w,h,sw,sh,want", [
    (True, 800, 600, 1920, 1080, True),     # ?kiosk=1
    (False, 1920, 1080, 1920, 1080, True),  # Chrome --kiosk, a full-screen tablet
    (False, 1280, 900, 1920, 1080, False),  # a normal browser window
])
def test_what_counts_as_a_wall_screen(kiosk, w, h, sw, sh, want):
    if _NODE is None:
        pytest.skip("node is not installed")
    js = _fn(_WALL_MODE, "wallScreen") + (
        f"\nconsole.log(JSON.stringify(wallScreen({json.dumps(kiosk)}, "
        f"{{innerWidth: {w}, innerHeight: {h}, screen: {{width: {sw}, height: {sh}}}}})));")
    res = subprocess.run([_NODE, "-e", js], capture_output=True, text=True, encoding="utf-8", timeout=30)
    assert res.returncode == 0, res.stderr
    assert json.loads(res.stdout) is want


# ── The opt-in report's view of wall screens (0.38.149) ───────────────────────
# 0.38.145's self-reload and full-screen rule could only be confirmed on real
# walls: the report says what kind of screen each page is, how a self-reload
# went, and how a ?view= link fared.

def _node(js):
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, "-e", js], capture_output=True, text=True, encoding="utf-8", timeout=30)
    assert res.returncode == 0, res.stderr
    return json.loads(res.stdout)


def test_both_panels_judge_screens_and_reloads_alike():
    for page in (_PANEL, _ATLAS):
        _uses_the_one_copy(page)


@pytest.mark.parametrize("panel,page,reloaded_for,how,want", [
    ("panel", NEW, NEW, "panel:kiosk", "kiosk"),           # came back on the build it went for
    ("atlas", NEW, NEW, "atlas:fullscreen", "fullscreen"),
    ("panel", OLD, NEW, "panel:fullscreen", "stuck"),      # came back on the old build
    ("panel", NEW, NEW, "atlas:kiosk", None),              # the other panel's reload
    ("panel", NEW, NEW, "", None),                         # an ordinary reload
    ("atlas", NEW, OLD, "atlas:kiosk", None),              # an older note, nothing to say
])
def test_how_a_self_reload_went(panel, page, reloaded_for, how, want):
    js = _fn(_WALL_MODE, "reloadOutcome") + (
        f"\nconsole.log(JSON.stringify(reloadOutcome({json.dumps(panel)}, {json.dumps(page)}, "
        f"{json.dumps(reloaded_for)}, {json.dumps(how)})));")
    assert _node(js) == want


@pytest.mark.parametrize("kiosk,w,idle,want", [
    (True, 800, False, "kiosk"),
    (False, 1920, True, "fullscreen_idle"),
    (False, 1920, False, "fullscreen_used"),
    (False, 1280, True, "windowed"),
])
def test_what_kind_of_screen(kiosk, w, idle, want):
    stub = f"function untouchedFor(ms){{ return {json.dumps(idle)}; }}\n"
    js = stub + _fn(_WALL_MODE, "wallScreen") + "\n" + _fn(_WALL_MODE, "screenKind") + (
        f"\nconsole.log(JSON.stringify(screenKind({json.dumps(kiosk)}, "
        f"{{innerWidth: {w}, innerHeight: 1080, screen: {{width: 1920, height: 1080}}}})));")
    assert _node(js) == want


def test_the_reports_are_wired_and_in_the_vocabulary():
    from custom_components.padspan_ha import telemetry as T
    panel, atlas = _PANEL.read_text(encoding="utf-8"), _ATLAS.read_text(encoding="utf-8")
    for src, name in ((panel, "panel"), (atlas, "atlas")):
        assert f'"wall_screen:{name}:" + screenKind(' in src
        assert f'"wall_reload:{name}:" + _reloadNote' in src
        assert f'sessionStorage.setItem("padspan_reload_how", "{name}:" +' in src
        assert all(T.event_allowed(f"wall_screen:{name}:{k}") for k in T.SCREEN_KINDS)
        assert all(T.event_allowed(f"wall_reload:{name}:{k}") for k in T.RELOAD_OUTCOMES)
    assert '"view_link:" + (this._keepsLinkedView(v) ? "kept" : off ? "forensics_off" : "edition")' in panel
    assert "this._countViewLink();" in panel
    assert all(T.event_allowed(f"view_link:{k}") for k in T.VIEW_LINK_OUTCOMES)
    assert not T.event_allowed("wall_screen:panel:huge") and not T.event_allowed("view_link:https")


def test_an_open_dialog_holds_a_reload_only_while_somebody_is_there():
    # A room or scanner dialog opened by one tap never closes by itself; if it
    # held the reload for good, a touch wall screen stayed on the old build.
    # ...but unsaved work under someone's hands never does (review: a trace in
    # Maps → Edit left for two minutes was lost to the reload).
    # tests/js/check_build.mjs runs _checkBuild (T0389); each guard removed fails its case.
    _ran(_harness("check_build.mjs"), "dialog: an open dialog with somebody there holds the reload",
         "dialog: an open dialog left two minutes is closed and the page reloads",
         "dialog: Mapping's Edit tab holds the reload even when idle", "dialog: a drag holds the reload even when idle")
