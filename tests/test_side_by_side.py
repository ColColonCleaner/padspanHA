"""The map beside its list on a wide panel (views/side_by_side.js), with a DOM shim and no layout.

The layout itself is a CSS container query, which no shim lays out. Here: the
elements land in the right column in their order, and the rule names the width
and the sticky map that the layout relies on.
"""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_VIEWS = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"
_SHIM = Path(__file__).resolve().parent / "js" / "dom_shim.mjs"
_NODE = shutil.which("node")

pytestmark = pytest.mark.skipif(not _NODE, reason="node is not installed")

_DRIVER = r"""
import { install } from 'SHIM';
install(globalThis);
const { sideBySide, SIDE_BY_SIDE_MIN_PX } = await import('SBS');
const mk = (id) => { const d = document.createElement("div"); d.id = id; return d; };
const root = sideBySide([mk("ctrl"), mk("map")], [mk("info"), mk("list")]);
const kids = (n) => [...n.children].map(c => c.id || c.className || c.tagName);
const cols = [...root.children].filter(c => c.className && c.className.includes("ps-sbs-in"));
const inner = cols[0];
const out = {
  rootClass: root.className,
  hasStyle: [...root.children].some(c => (c.tagName || "").toLowerCase() === "style"),
  css: ([...root.children].find(c => (c.tagName || "").toLowerCase() === "style") || {}).textContent || "",
  columns: inner ? [...inner.children].map(c => c.className) : [],
  mapCol: inner ? kids(inner.children[0]) : [],
  listCol: inner ? kids(inner.children[1]) : [],
  min: SIDE_BY_SIDE_MIN_PX,
};
const skip = sideBySide([mk("a")], [null, mk("b"), undefined]);
out.skipList = kids([...skip.children].find(c => c.className && c.className.includes("ps-sbs-in")).children[1]);
console.log(JSON.stringify(out));
"""


@pytest.fixture(scope="module")
def sbs() -> dict:
    script = _DRIVER.replace("'SHIM'", f"'{_SHIM.as_uri()}'").replace("'SBS'", f"'{(_VIEWS / 'side_by_side.js').as_uri()}'")
    res = subprocess.run([str(_NODE), "--input-type=module", "-e", script],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert res.returncode == 0, f"side-by-side driver failed:\n{res.stderr[-3000:]}"
    return json.loads(res.stdout.strip().splitlines()[-1])


def test_the_map_column_holds_the_map_elements_in_order(sbs: dict) -> None:
    assert sbs["columns"] == ["ps-sbs-map", "ps-sbs-list"]
    assert sbs["mapCol"] == ["ctrl", "map"]


def test_the_list_column_holds_the_list_elements_in_order(sbs: dict) -> None:
    assert sbs["listCol"] == ["info", "list"]


def test_a_missing_element_is_left_out(sbs: dict) -> None:
    assert sbs["skipList"] == ["b"]


def test_the_rule_stacks_below_the_width_and_keeps_the_map_in_view_beside_it(sbs: dict) -> None:
    assert sbs["rootClass"] == "ps-sbs"
    assert sbs["hasStyle"]
    assert "container-type:inline-size" in sbs["css"].replace(" ", "")
    assert f"min-width:{sbs['min']}px" in sbs["css"].replace(" ", "")
    assert "position:sticky" in sbs["css"].replace(" ", "")
