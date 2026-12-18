# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""tests/js/obj_model.mjs runs views/obj_model.js, Live Aboard's reader of Sweet Home 3D's OBJ and MTL files
(Projects T0389 A225), under node, and these tests read its result."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def result() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "obj_model.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


@pytest.mark.parametrize("prefix,least", [("obj:", 3), ("mtl:", 1), ("paths:", 1)])
def test_each_part_of_the_reader(result, prefix, least) -> None:
    got = {k: v for k, v in result["cases"].items() if k.startswith(prefix)}
    assert len(got) >= least, (prefix, sorted(result["cases"]))
    bad = [f for f in result["failures"] if f["name"].startswith(prefix)]
    assert all(got.values()) and not bad, json.dumps(bad[:4], indent=2, ensure_ascii=False)


def test_the_reader_imports_nothing() -> None:
    """The reader is plain code: no three.js, no page, no network."""
    src = (_WWW / "views" / "obj_model.js").read_text(encoding="utf-8")
    assert "import " not in src and "fetch(" not in src and "document" not in src
