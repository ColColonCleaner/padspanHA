# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The Forensics page's tables sort on the shared table (T0389).

Recorded and Possible were hand-built tables in the server's order. Both now draw views/data_table.js
sortableTable: the server's order before any click (the most time in the window, the newest last-seen), a header
click sorts in place, and the order stays for the next draw. tests/js/forensics_tables.mjs runs the page itself.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_VIEWS = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"
_NODE = shutil.which("node")


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_the_tables_sort_for_real() -> None:
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "forensics_tables.mjs"), str(_VIEWS)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert res.returncode == 0, res.stderr[-2000:]
    got = json.loads(res.stdout.strip().splitlines()[-1])
    assert len(got) >= 12, sorted(got)
    bad = {k: v for k, v in got.items() if not v["ok"]}
    assert not bad, json.dumps(bad, indent=2, ensure_ascii=False)[:3000]


def test_no_hand_built_table_is_left() -> None:
    src = (_VIEWS / "forensics.js").read_text(encoding="utf-8")
    assert 'el("table"' not in src
    assert 'id:"forensics-recorded"' in src and 'id:"forensics-possible"' in src
