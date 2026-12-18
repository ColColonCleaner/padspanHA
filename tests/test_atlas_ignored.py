# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Mapping → Ignored (Projects T0389): entities the Atlas leaves out of its work entirely.

The setting atlas_ignored_entities is a list of entity ids. views/lights_map.js withoutIgnored drops them from the
states before gatherLights at each place that gathers the Atlas's entities, so an ignored entity gets no tile, code,
count or row, where the hidden set (lights_hidden) only takes a light off the map. tests/js/atlas_ignored.mjs runs the
helper for real.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_CC = _ROOT / "custom_components" / "padspan_ha"
_WWW = _CC / "www" / "padspan-ha"
_NODE = shutil.which("node")


def _js(p: Path) -> str:
    return p.read_text(encoding="utf-8").replace("\r\n", "\n")


@pytest.fixture(scope="module")
def harness() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "atlas_ignored.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-2000:]}"
    return json.loads(lines[-1])


def test_the_helper_drops_the_ignored_and_keeps_the_rest(harness) -> None:
    assert len(harness["cases"]) >= 8, harness["cases"]
    assert not harness["failures"], json.dumps(harness["failures"], indent=2)


def test_each_place_that_gathers_the_atlas_drops_the_ignored_first() -> None:
    panel = _js(_WWW / "lights_panel.js")
    assert "gatherLights(withoutIgnored(this._hass?.states||{}, this.state._ignoredEntities)," in panel
    assert "this.state._ignoredEntities = Array.isArray(s.atlas_ignored_entities) ? s.atlas_ignored_entities : [];" in panel
    maps = _js(_WWW / "views" / "maps.js")
    assert "gatherLights(withoutIgnored(ctx.hass?.states || {}, ctx.state.settings?.atlas_ignored_entities)," in maps
    rooms = _js(_WWW / "views" / "rooms.js")
    assert "_LM.gatherLights(_LM.withoutIgnored((ctx.hass && ctx.hass.states) || {}, s.atlas_ignored_entities)," in rooms
    # The Atlas replayed from history (House activity) leaves them out too.
    activity = _js(_WWW / "views" / "house_activity.js")
    assert activity.count("gatherLights(withoutIgnored(") == 2 and "settings.atlas_ignored_entities" in activity
    # No other place gathers the Atlas's entities without the list.
    for p in _WWW.rglob("*.js"):
        text = _js(p)
        for m in re.finditer(r"gatherLights\(", text):
            i = m.start()
            line = text[text.rfind("\n", 0, i) + 1:text.find("\n", i)]
            if "function gatherLights" in line:
                continue
            # The Ignored page itself lists the candidates before the list.
            if line.strip().startswith("const candidates = gatherLights(states,"):
                continue
            assert "withoutIgnored(" in line, (p.name, line.strip())


def test_mapping_has_the_ignored_tab_left_of_the_atlas_builder_and_lists_like_the_hide_list() -> None:
    maps = _js(_WWW / "views" / "maps.js")
    assert '["ignored",t("Ignored")],["lights",t("Atlas builder")]' in maps, "left of Atlas builder"
    assert 'activeTab==="ignored" ? _ignoredTab(ctx) :' in maps
    tab = maps[maps.index("function _ignoredTab(ctx){"):maps.index("function _help(ctx){")]
    # The Atlas's own candidates, then the ignored ones that Home Assistant no longer holds.
    assert "const candidates = gatherLights(states," in tab and "...ignoredNow()" in tab
    # A toggle for All, Ignored and Included, and a filter.
    assert '["all", t("All")], ["ignored", t("Ignored")], ["included", t("Included")]' in tab
    assert "ctx.state._ignoredShow = id; fill();" in tab and "eid.toLowerCase().includes(q)" in tab
    # One button for each entity, and a button for every result of the filter, each saved through the setting.
    assert 'isIgnored ? t("Include") : t("Ignore")' in tab
    assert 't("Ignore all {n} results"' in tab and 't("Include all {n} results"' in tab
    assert "await ctx.actions.settingsSet({ atlas_ignored_entities: [...next] });" in tab
    assert "save([...on, ...toIgnore])" in tab and "save([...on].filter(e => !gone.has(e)))" in tab
    # The rows are capped and the search fills the list in place, so the box keeps the focus.
    assert "m.slice(0, IGNORED_ROWS)" in tab and "ctx.state._ignoredQuery = e.target.value; fill();" in tab


def test_the_settings_command_takes_the_list() -> None:
    ws = _js(_CC / "ws_settings.py")
    assert 'vol.Optional("atlas_ignored_entities"): _LIST,' in ws
    assert 'payload["atlas_ignored_entities"] = _texts(msg["atlas_ignored_entities"])' in ws
