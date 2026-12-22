"""Unit tests for the top-down projection that the Calibration maps use in 2D Map Mode (pure, no DOM)."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_VIEWS = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"
_NODE = shutil.which("node")

pytestmark = pytest.mark.skipif(not _NODE, reason="node is not installed")

_DRIVER = r"""
import { flatFit, flatProjection, flatFocusPositions } from 'FLAT';
const out = {};
const xf = (sx, sy, ox = 0, oy = 0) => ({ mapPt: (cx, cy) => [ox + cx * sx, oy + cy * sy] });
out.one = flatFit({ a: xf(1, 0.75) }, 760, 940);
out.none = flatFit({}, 760, 940);
out.wide = flatFit({ a: xf(2, 0.5, -1, 0.25) }, 760, 940);
out.tall = flatFit({ a: xf(0.5, 2) }, 760, 940);
const p = flatProjection(out.one);
out.corner0 = p.iso(0, 0, 0);
out.corner1 = p.iso(1, 0.75, 0);
out.zIgnored = [p.iso(0.3, 0.6, 0), p.iso(0.3, 0.6, 5)];
out.round = p.invIso(...p.iso(0.3, 0.6, 2), 2);
out.levels = flatFocusPositions([-1, 0, 1]);
out.noLevels = flatFocusPositions([]);
console.log(JSON.stringify(out));
"""


@pytest.fixture(scope="module")
def flat() -> dict:
    script = _DRIVER.replace("from 'FLAT'", f"from '{(_VIEWS / 'flat_projection.js').as_uri()}'")
    res = subprocess.run([str(_NODE), "--input-type=module", "-e", script],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert res.returncode == 0, f"flat driver failed:\n{res.stderr[-3000:]}"
    return json.loads(res.stdout.strip().splitlines()[-1])


def test_one_map_fills_the_width_inside_the_padding(flat: dict) -> None:
    assert flat["one"] == {"s": 700, "x": 30, "y": 30}


def test_no_map_fits_the_unit_square(flat: dict) -> None:
    assert flat["none"]["s"] == 700


def test_a_map_off_the_origin_is_moved_into_view(flat: dict) -> None:
    w = flat["wide"]
    assert w["s"] == 350
    assert w["x"] + -1 * w["s"] == 30
    assert w["y"] + 0.25 * w["s"] == 30


def test_a_tall_map_fits_the_height(flat: dict) -> None:
    t = flat["tall"]
    assert t["s"] == 440
    assert t["x"] + 0.5 * t["s"] / 2 == 380


def test_corners_land_on_the_fit(flat: dict) -> None:
    assert flat["corner0"] == [30, 30]
    assert flat["corner1"] == [730, 555]


def test_the_floor_level_does_not_move_a_point(flat: dict) -> None:
    assert flat["zIgnored"][0] == flat["zIgnored"][1]


def test_a_click_maps_back_to_the_same_world_point(flat: dict) -> None:
    assert flat["round"] == pytest.approx([0.3, 0.6])


def test_focus_steps_through_single_floors_only(flat: dict) -> None:
    assert flat["levels"] == [-1, 0, 1]
    assert flat["noLevels"] == [None]
