# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The Atlas's links to a PadSpan page open it with no page load (T0389).

The Atlas's "Settings → Atlas ›", its "Set it up" lines, its tips and its builder link called
window.location.assign, so each one loaded the whole Home Assistant page again. Inside the PadSpan panel
(Atlas as Overview) the panel now opens the page itself (panel.js _openPage). From the sidebar Atlas, Home
Assistant's own route change carries the address, and panel.js reads it at its start or in _urlLinks.
"""

from __future__ import annotations

from pathlib import Path

_WWW = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"


def _read(rel: str) -> str:
    return (_WWW / rel).read_text(encoding="utf-8").replace("\r\n", "\n")


def _body(src: str, head: str) -> str:
    i = src.index(head)
    return src[i:src.index("\n  }\n", i)]


def test_the_atlas_opens_no_panel_page_by_a_page_load() -> None:
    panel = _read("lights_panel.js")
    assert "window.location.assign(`/padspan-ha" not in panel
    assert "goTo: this._basicMode() || kiosk ? null : (t)=>this._goPanel(t)," in panel
    assert 'this._goPanel({ view: "maps", tab: "lights", light: eid || "" });' in panel
    go = _body(panel, "  _goPanel(t){")
    assert 'this._embedded && typeof this._panelGo === "function" && this._panelGo(t)' in go
    assert 'history.pushState(null, "", path); window.dispatchEvent(new CustomEvent("location-changed"' in go


def test_overview_hands_the_atlas_the_panel_opener() -> None:
    assert "app._panelGo = (where) => !!(ctx.actions.openPage && ctx.actions.openPage(where));" in _read("views/overview.js")


def test_the_panel_opens_a_page_from_a_route_change() -> None:
    panel = _read("panel.js")
    assert "openPage: (p)=>this._openPage(p)," in panel
    page = _body(panel, "  _openPage(p){")
    assert 'else if(v === "settings") this.state._settingsTab = tab;' in page
    assert 'this.state._settingsPart = part;' in page
    assert "this._openCountedView(v);" in page
    links = _body(panel, "  _urlLinks(){")
    # Any other ?view= that a route change brings is upstream's: its tab, part and light, then the screen (_linkParts).
    assert "if(this._keepsLinkedView(v)){ this._linkParts(q); this._openLinkedView(v); }" in links
