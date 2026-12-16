"""The Bluetooth page's Search box keeps its focus and filters the Receivers tab.

Each key rebuilt the page through ctx.actions.renderRooms(), which replaced the
input element, so the box lost its focus after one character. The Receivers tab
took the unfiltered advertisement list, so a search changed nothing there. The
box now takes its focus and cursor back after each rebuild (keepTyping), and the
Receivers tab keeps the receivers that match or that hear a match, and lists only
the matching devices. Find the one in your hand still reads every device (T0389).

tests/js/bt_search.mjs renders the real Bluetooth view.
"""
from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_NODE = shutil.which("node")


@pytest.fixture(scope="module")
def bt() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "bt_search.mjs"), str(_ROOT)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


@pytest.mark.parametrize("prefix", ["focus:", "receivers:", "devices:", "hold:", "empty:", "baseline:"])
def test_the_harness_covers_each_part(bt, prefix) -> None:
    got = {k: v for k, v in bt["cases"].items() if k.startswith(prefix)}
    assert got, f"no {prefix} case ran: {sorted(bt['cases'])}"
    bad = [f for f in bt["failures"] if f["name"].startswith(prefix)]
    assert all(got.values()) and not bad, json.dumps(bad[:4], indent=2, ensure_ascii=False)


def test_every_case_passes(bt) -> None:
    assert not bt["failures"], json.dumps(bt["failures"][:6], indent=2, ensure_ascii=False)


def test_a_poll_redraws_the_bluetooth_page_and_a_search_box_does_not_freeze_it() -> None:
    # No poll redrew the Bluetooth page, and a focused input stopped every poll redraw (T0389).
    panel = (_ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "panel.js").read_text(encoding="utf-8")
    assert 'const _slowViews = new Set(["follow","monitor","receivers","bluetooth"]);' in panel
    assert 'const _interval = _view === "bluetooth" ? 4_500 : _SLOW_INTERVAL;' in panel
    assert "if(sinceLastRender >= _interval && !_typing){" in panel
    assert 'const keeps = typeof active.hasAttribute === "function" && active.hasAttribute("data-keep-focus");' in panel
    assert '".bt-list",".bt-panel"]' in panel
