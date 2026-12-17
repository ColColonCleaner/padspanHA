"""Small fixes from the 2026-11-11/12 reviews whose behaviour has no runnable harness: the wiring is held here.
(The Rooms page's busy button is run in tests/js/rooms_page.mjs, the 3D card's Escape in tests/js/live_aboard_use.mjs.)"""
from pathlib import Path

_WWW = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_VIEWS = _WWW / "views"


def test_the_scale_bar_is_an_ordinary_row_on_a_phone() -> None:
    # Held at the bottom of a 390 px screen it lay over the picture, where the two ends are tapped. Run in
    # tests/js/scale_nudge.mjs (T0389): held at the bottom on a wide screen, an ordinary row at 600 px or less. A bar
    # that ignores the width, or a style whose words the replace no longer finds, fails it.
    import json
    import shutil
    import subprocess

    import pytest
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    res = subprocess.run([node, str(Path(__file__).parent / "js" / "scale_nudge.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=180)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    cases = json.loads(lines[-1])["cases"]
    assert cases.get("the nudge: its bar is held at the bottom on a wide screen and an ordinary row on a phone") is True, cases


def test_the_atlas_header_tip_follows_the_tick_as_it_is_pressed() -> None:
    # The card tells the host at each tick: run in tests/js/atlas_flat_show.mjs (T0389). The Atlas page's own
    # onShowLine, which rewrites the tip, stays as text.
    import json
    import shutil
    import subprocess

    import pytest
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    res = subprocess.run([node, str(Path(__file__).parent / "js" / "atlas_flat_show.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    assert json.loads(lines[-1])["cases"].get("header tip: a tick of Tap a light to switch it tells the host, as it is pressed") is True
    lp = (_WWW / "lights_panel.js").read_text(encoding="utf-8")
    assert ('onShowLine: (key)=>{ if(key === "emergency_button"){ this._render(); return; } '
            "if(this._tipEl) this._tipEl.textContent = this._tipText(); },") in lp
    assert '(this._tipEl = el("span",{class:"lv-hint"},this._tipText())),' in lp


def test_the_builder_guide_is_seen_once_it_has_opened_itself() -> None:
    """tests/js/maps_builder_guide.mjs draws Mapping → Atlas builder on two new pages with one localStorage (T0389):
    the first opens the guide by itself and marks it seen at once, so the second, after the guide was left open,
    opens none. With the guide marked seen only on close, two cases fail."""
    import json
    import shutil
    import subprocess

    import pytest
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    res = subprocess.run([node, str(Path(__file__).parent / "js" / "maps_builder_guide.mjs"), str(_VIEWS)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-2000:]
    out = json.loads(lines[-1])
    guide = {k: v for k, v in out["cases"].items() if k.startswith("guide:")}
    assert len(guide) == 5 and all(v == "ok" for v in guide.values()), out


def test_one_receiver_is_not_receivers() -> None:
    assert 'tn(sc, "1 receiver", "{n} receivers")' in (_VIEWS / "calibration.js").read_text(encoding="utf-8")
    tr = (_VIEWS / "training.js").read_text(encoding="utf-8")
    assert ">Radios</text>" not in tr and "Edit → Radios" not in tr
