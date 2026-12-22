# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Mapping → Atlas builder keeps its map card across a full draw of Mapping, as the sidebar Atlas keeps its own
(host.keepCard; Projects T0389 A182 step 2), run in node by tests/js/atlas_keep_builder.mjs. With the builder's
keepCard taken out, its two kept-card cases fail."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_NODE = shutil.which("node")


def test_the_builder_keeps_its_card_until_what_it_is_built_from_changes() -> None:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "atlas_keep_builder.mjs"), str(_WWW).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=180)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    out = json.loads(lines[-1])
    assert not out["failures"], {k: out["cases"].get(k) for k in out["failures"]}
    assert len(out["cases"]) == 5
