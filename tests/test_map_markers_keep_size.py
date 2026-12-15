# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Markers and labels keep their size on screen while a map zooms (T0389).

pan_zoom.js zooms a map by a CSS scale on one layer, so each beacon, receiver,
label and pin grew with the plan, and a zoom neither separated crowded markers
nor helped a precise placement. The zoom now writes --pz-inv (1 / scale) on that
layer. keepSize(x, y) scales an SVG element by it about its own point, and the
Mapping stage's HTML pins and labels take the same scale from styles.css. On
Beacon Tune the scale sits on a group inside the dragged one, because a CSS
scale on the dragged group would also shrink its drag translate.
"""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_VIEWS = _WWW / "views"
_NODE = shutil.which("node")


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8").replace("\r\n", "\n")


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_keep_size_scales_about_the_point() -> None:
    url = (_VIEWS / "pan_zoom.js").as_uri()
    js = f"const m = await import({url!r}); console.log(m.keepSize(12, 34.5));"
    res = subprocess.run([_NODE, "--input-type=module", "-e", js], capture_output=True, text=True,
                         encoding="utf-8", timeout=30)
    assert res.returncode == 0, res.stderr
    assert res.stdout.strip() == "transform-box:view-box;transform-origin:12px 34.5px;scale:var(--pz-inv,1)"


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_the_zoom_writes_the_inverse_scale() -> None:
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "pan_zoom_touch.mjs"), str(_VIEWS)],
                         capture_output=True, text=True, encoding="utf-8", timeout=30)
    assert res.returncode == 0, res.stderr
    import json
    out = json.loads(res.stdout.strip().splitlines()[-1])["wheelInv"]
    assert float(out["inv"]) == pytest.approx(1 / out["scale"]) and out["scale"] > 1


def test_beacon_tune_scales_inside_the_dragged_group() -> None:
    cal = _read(_VIEWS / "calibration.js")
    i = cal.index('s += `<g data-bk-id="${_esc(bk.id)}"')
    assert cal.index('s += `<g data-bk-keep style="${keepSize(bx, by)}">`;', i) - i < 400
    assert "keepSize(rx, ry)" in cal                      # receivers
    assert cal.count('s += `<g style="${keepSize(gx, gy)}">`;') == 2   # both server marks
    assert 'pinSvg = `<g style="${keepSize(px, py)}">' in cal          # Pin & Listen
    assert 'const targetSvg = `<g style="${keepSize(tx, ty)}">' in cal  # Roam


def test_the_mapping_stage_pins_keep_their_size() -> None:
    css = _read(_WWW / "styles.css")
    assert ".mapoverlay > *{transform-origin:0 0;scale:var(--pz-inv,1)}" in css
