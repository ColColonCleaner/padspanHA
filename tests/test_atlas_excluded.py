# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Mapping → Excluded (Projects T0389): entities the Atlas leaves out of its work entirely.

The setting atlas_excluded_entities is a list of entity ids. views/lights_map.js withoutExcluded drops them from the
states before gatherLights at each place that gathers the Atlas's entities, so an excluded entity gets no tile, code,
count or row, where the hidden set (lights_hidden) only takes a light off the map. tests/js/atlas_excluded.mjs runs the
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
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "atlas_excluded.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-2000:]}"
    return json.loads(lines[-1])


def test_the_helper_drops_the_excluded_and_keeps_the_rest(harness) -> None:
    assert len(harness["cases"]) >= 8, harness["cases"]
    assert not harness["failures"], json.dumps(harness["failures"], indent=2)


def test_each_place_that_gathers_the_atlas_drops_the_excluded_first() -> None:
    panel = _js(_WWW / "lights_panel.js")
    assert "gatherLights(withoutExcluded(this._hass?.states||{}, this.state._excludedEntities)," in panel
    assert "this.state._excludedEntities = Array.isArray(s.atlas_excluded_entities) ? s.atlas_excluded_entities : [];" in panel
    maps = _js(_WWW / "views" / "maps.js")
    assert "gatherLights(withoutExcluded(ctx.hass?.states || {}, ctx.state.settings?.atlas_excluded_entities)," in maps
    rooms = _js(_WWW / "views" / "rooms.js")
    assert "_LM.gatherLights(_LM.withoutExcluded((ctx.hass && ctx.hass.states) || {}, s.atlas_excluded_entities)," in rooms
    # The Atlas replayed from history (House activity) leaves them out too.
    activity = _js(_WWW / "views" / "house_activity.js")
    assert activity.count("gatherLights(withoutExcluded(") == 2 and "settings.atlas_excluded_entities" in activity
    # No other place gathers the Atlas's entities without the list.
    for p in _WWW.rglob("*.js"):
        text = _js(p)
        for m in re.finditer(r"gatherLights\(", text):
            i = m.start()
            line = text[text.rfind("\n", 0, i) + 1:text.find("\n", i)]
            if "function gatherLights" in line:
                continue
            # The Excluded page itself lists the candidates before the list.
            if line.strip().startswith("const candidates = gatherLights(states,"):
                continue
            assert "withoutExcluded(" in line, (p.name, line.strip())


def test_mapping_has_the_excluded_tab_left_of_the_atlas_builder_with_three_statuses() -> None:
    maps = _js(_WWW / "views" / "maps.js")
    assert '["excluded",t("Excluded")],["lights",t("Atlas builder")]' in maps, "left of Atlas builder"
    assert 'activeTab==="excluded" ? _excludedTab(ctx) :' in maps
    tab = maps[maps.index("function _excludedTab(ctx){"):maps.index("function _help(ctx){")]
    # The Atlas's own candidates, then the listed ones that Home Assistant no longer holds.
    assert "const candidates = gatherLights(states," in tab and "...excludedNow(), ...includedNow()" in tab
    # Three statuses: a row of filters for them side by side, the current one on, and the counts.
    assert '["all", t("All")], ["included", words.included], ["excluded", words.excluded], ["undecided", words.undecided]' in tab
    assert 'tgl("blue", mode() === id,' in tab and "ctx.state._excludedShow = id; fill();" in tab
    assert 'ex.has(eid) ? "excluded" : inc.has(eid) ? "included" : "undecided"' in tab, "neither list: undecided"
    # The filter is the text as typed: no trim.
    assert 'const query = () => String(ctx.state._excludedQuery || "").toLowerCase();' in tab and ".trim()" not in tab
    # Include and Exclude on each row, the status's own strong, and pressing it again takes the entity back to undecided.
    assert 'tgl("green", status === "included", t("Include")' in tab and 'tgl("red", status === "excluded", t("Exclude")' in tab
    assert 'status === "included" ? "undecided" : "included"' in tab and 'status === "excluded" ? "undecided" : "excluded"' in tab
    assert tab.index('tgl("green", status === "included"') < tab.index("nameOf(eid)),"), "the buttons stand left of the name"
    # The status word beside the id takes its button's tone, and an undecided entity has none.
    assert "statusWord(status)" in tab and '`lv-tgl tone-${status === "included" ? "green" : "red"} on`' in tab
    assert 'status === "undecided" ? words[status]' in tab
    # A button for every result, and one save for both lists.
    assert 't("Include all {n} results"' in tab and 't("Exclude all {n} results"' in tab
    assert "const was = includedNow(), msg = { atlas_excluded_entities: [...ex] };" in tab
    assert "msg.atlas_included_entities = [...inc];" in tab and "await ctx.actions.settingsSet(msg);" in tab
    # The rows are capped and the search fills the list in place, so the box keeps the focus.
    assert "m.slice(0, EXCLUDED_ROWS)" in tab and "ctx.state._excludedQuery = e.target.value; fill();" in tab
    css = (_WWW / "styles.css").read_text(encoding="utf-8")
    assert ".lv-tgl.tone-red.on" in css and ".lv-tgl.tone-green:not(.on)" in css and ".lv-tgl.tone-red:not(.on)" in css


def test_a_saved_list_moves_to_the_new_key_and_the_old_key_goes() -> None:
    """The setting was atlas_ignored_entities until 2026-12-18 (T0389 A253); the screen says Excluded, so the key does."""
    from custom_components.padspan_ha.settings_store import excluded_entities_stamp
    data = {"atlas_ignored_entities": ["light.a", "light.b"], "other": 1}
    assert excluded_entities_stamp(data) is True
    assert data == {"atlas_excluded_entities": ["light.a", "light.b"], "other": 1}
    assert excluded_entities_stamp(data) is False                        # once: the old key is gone
    # A list that is already under the new key stays, and the old key still goes.
    both = {"atlas_ignored_entities": ["light.old"], "atlas_excluded_entities": ["light.new"]}
    assert excluded_entities_stamp(both) is True and both == {"atlas_excluded_entities": ["light.new"]}
    # A restore and a load both call it.
    assert "excluded_entities_stamp(self.data)" in _js(_CC / "settings_store.py")
    assert "excluded_entities_stamp(data)" in _js(_CC / "ws_backup.py")


def test_the_settings_command_takes_the_list() -> None:
    ws = _js(_CC / "ws_settings.py")
    assert 'vol.Optional("atlas_excluded_entities"): _LIST,' in ws
    assert 'payload["atlas_excluded_entities"] = _texts(msg["atlas_excluded_entities"])' in ws
    assert 'vol.Optional("atlas_included_entities"): _LIST,' in ws
    assert 'payload["atlas_included_entities"] = _texts(msg["atlas_included_entities"])' in ws
