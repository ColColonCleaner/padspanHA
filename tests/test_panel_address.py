# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The browser's address follows the panel, so Back and a reload keep the PadSpan page (T0389).

tests/js/panel_address.mjs runs panel.js's _addressPage, _syncAddress and
_addressPop under node, with a stand-in browser history.
"""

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
def run() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "panel_address.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run: dict) -> None:
    assert not run["failures"], {k: run["cases"][k] for k in run["failures"]}
    assert len(run["cases"]) >= 13


def test_the_panel_listens_for_back_and_writes_after_each_render() -> None:
    """tests/js/focus_guard_cap.mjs lifts panel.js's _renderCurrentView and connectedCallback's Back block (T0389):
    each render turn writes the address once, after the render; the Back listener is added once however often the
    panel is attached, and Back runs _addressPop. With the write done during each render, or the listener added on
    each attach, a case fails."""
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "focus_guard_cap.mjs"), str(_WWW / "panel.js")],
                         capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert res.returncode == 0, res.stdout + res.stderr
    for name in ("address: written once after each render turn, not during it",
                 "address: one Back listener however often attached, and Back runs _addressPop"):
        assert f"ok   {name}" in res.stdout, (name, res.stdout)
