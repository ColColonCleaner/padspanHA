"""0.38.182: the panel says what the code does (workbook Backlog, 'panel vs code')."""
from pathlib import Path

from custom_components.padspan_ha.presence_rules import is_outdoor_floor, room_change_delay_s

ROOT = Path(__file__).resolve().parents[1]
CC = ROOT / "custom_components" / "padspan_ha"
VIEWS = CC / "www" / "padspan-ha" / "views"


def test_room_change_delay_zero_is_zero():
    assert room_change_delay_s({}) == 40.0
    assert room_change_delay_s({"room_change_delay_s": None}) == 40.0
    assert room_change_delay_s({"room_change_delay_s": 0}) == 0.0
    assert room_change_delay_s({"room_change_delay_s": 0.0}) == 0.0
    assert room_change_delay_s({"room_change_delay_s": 45}) == 45.0
    assert room_change_delay_s({"room_change_delay_s": 999}) == 300.0
    assert room_change_delay_s({"room_change_delay_s": "x"}) == 40.0
    for f in ("presence_coordinator.py", "ws_capture.py"):
        assert 'get("room_change_delay_s") or 20' not in (CC / f).read_text(encoding="utf-8"), f


def test_room_change_delay_default_40_and_a_saved_20_stays():
    """November 2026: the default went from 20 s to 40 s. The key stays out of
    DEFAULT_SETTINGS, so loading never writes the default into an install's
    file: an install that never saved a delay takes 40 s, one that saved 20 s
    keeps 20 s, and the panel shows the same number the vote uses."""
    from custom_components.padspan_ha.presence_rules import ROOM_CHANGE_DELAY_DEFAULT_S
    from custom_components.padspan_ha.settings_store import DEFAULT_SETTINGS
    assert ROOM_CHANGE_DELAY_DEFAULT_S == 40.0
    assert "room_change_delay_s" not in DEFAULT_SETTINGS
    assert room_change_delay_s({**DEFAULT_SETTINGS}) == 40.0
    assert room_change_delay_s({**DEFAULT_SETTINGS, "room_change_delay_s": 20}) == 20.0
    js = (VIEWS / "settings.js").read_text(encoding="utf-8")
    assert "Number(settings.room_change_delay_s) : 40)" in js


def test_outdoor_rules_read_registry_floors():
    src = (CC / "presence_coordinator.py").read_text(encoding="utf-8")
    assert "== OUTSIDE_FLOOR_ID" not in src
    assert "OUTSIDE_FLOOR_ID in {" not in src
    assert is_outdoor_floor("outside") and is_outdoor_floor("__outside__") and not is_outdoor_floor("ground")


def test_dead_constants_gone():
    src = (CC / "presence_coordinator.py").read_text(encoding="utf-8")
    assert "_VG_RAPID_COOLDOWN_S" not in src
    assert "_RELIABILITY_FLOOR" not in src
    assert "At 10 s/poll" not in src


def test_panel_defaults_and_c3():
    st = (VIEWS / "settings.js").read_text(encoding="utf-8")
    assert "Default: 10s" not in st and "Default: 5s" in st
    assert "instant room switching" not in st
    assert "presence_poll_interval_s) : 10)" not in st
    bt = (VIEWS / "bluetooth.js").read_text(encoding="utf-8")
    assert '"Not recommended"' not in bt


def test_vote_requirement_never_exceeds_the_window():
    """Run (presence_rules.required_votes), where this test read two lines of the poll as text before (T0389)."""
    from custom_components.padspan_ha.presence_rules import required_votes

    def need(n, thr, dwell=300.0, outdoor=False, floor=False, rapid=False, spatial=False):
        return required_votes(n_votes=n, threshold=thr, dwell_s=dwell, outdoor_cross=outdoor, cross_floor=floor,
                              rapid_or_distant=rapid, spatial_confirms=spatial)
    # A one-vote window (the shortest Room Change Delay): no move ever needs more than the window holds.
    for kw in ({}, {"floor": True, "dwell": 30.0, "spatial": True}, {"floor": True, "dwell": 90.0},
               {"outdoor": True}, {"rapid": True}, {"floor": True, "dwell": 30.0}):
        assert need(1, 1, **kw) <= 1, kw
    assert need(5, 3) == 3                                                   # a normal move: the threshold
    assert need(5, 3, floor=True, dwell=90.0) == 4                           # another floor within two minutes
    assert need(5, 3, floor=True, dwell=30.0) == 5                           # within a minute: every vote
    assert need(5, 3, floor=True, dwell=30.0, spatial=True) == 4             # ...unless the spatial solve agrees
    assert need(5, 3, outdoor=True) == 5 and need(5, 3, outdoor=True, spatial=True) == 3
    assert need(5, 3, rapid=True) == 5 and need(5, 3, rapid=True, spatial=True) == 3
    # The poll asks this rule and keeps none of its own.
    src = (CC / "presence_coordinator.py").read_text(encoding="utf-8")
    assert "_required = _required_votes(" in src and "vote_threshold + 1" not in src
