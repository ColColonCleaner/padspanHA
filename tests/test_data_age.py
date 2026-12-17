# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""How old the live data is, on every page (T0389).

The owner: "I also cannot see how old data is on most pages/tables." The panel's top bars show the newest live
snapshot's arrival as an age that counts up each second (panel.js _paintDataAge, the live-time ticker). Hidden in
Sample mode and before the first snapshot. tests/js/data_age.mjs runs the method itself.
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
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "data_age.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(run) -> None:
    assert len(run["cases"]) == 4 and not run["failures"], json.dumps(run["failures"], indent=2, ensure_ascii=False)


def test_the_top_bars_hold_the_age_and_each_poll_paints_it() -> None:
    """The two top bars hold the age (their markup). tests/js/panel_poll.mjs runs the rest (T0389): each good poll,
    on a page drawn once too, paints the badges once, and the badges' paint paints the age. With either call gone,
    a case fails."""
    panel = (_WWW / "panel.js").read_text(encoding="utf-8")
    assert 'id="dataAgeBadge"' in panel and 'id="mobileDataAge"' in panel
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(_ROOT / "tests" / "js" / "panel_poll.mjs"), str(_WWW).replace("\\", "/")],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    cases = json.loads(lines[-1])["cases"]
    for name in ("each good poll paints the top bars, on a page drawn once too", "the badges' paint paints the data mode and the age"):
        assert cases.get(name) == "ok", (name, cases.get(name))
