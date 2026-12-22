# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The device dialog's tables go through one helper, panel.js shellTable (T0389).

panel.js loads views/data_table.js without waiting, as each of its helper modules. The Detection sources table kept
a hand-built copy for the moment before the module is in, and the two Raw BLE data tables were hand-built. All three
now go through shellTable: the shared sortable table once the module is in, else one plain table from the same
columns and rows. tests/js/shell_table.mjs runs the helper both ways.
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


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_the_helper_both_ways() -> None:
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "shell_table.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    assert res.returncode == 0, res.stderr[-2000:]
    got = json.loads(res.stdout.strip().splitlines()[-1])
    assert len(got) >= 7, sorted(got)
    bad = {k: v for k, v in got.items() if not v["ok"]}
    assert not bad, json.dumps(bad, indent=2, ensure_ascii=False)[:3000]


def test_the_dialog_tables_use_it() -> None:
    panel = (_WWW / "panel.js").read_text(encoding="utf-8")
    assert panel.count('el("table"') == 1                      # shellTable's own fallback
    for table_id in ("object-detail-sources", "object-detail-manufacturer-data", "object-detail-service-data"):
        assert f'shellTable({{ id: "{table_id}"' in panel or f'id: "{table_id}"' in panel, table_id
    assert panel.count("shellTable({") == 3
