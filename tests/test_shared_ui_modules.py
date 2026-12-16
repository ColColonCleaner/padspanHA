"""The shared live-time and table modules for PadSpan's whole UI (T0389).

views/live_time.js: one age format (a copy rounded the seconds and wrote "7m 60s"), ages drawn as elements that
hold their moment, and one 1 s timer that counts them up between redraws. views/data_table.js: a default sort
order for each table, and headers that sort. tests/js/shared_ui_modules.mjs runs both.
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
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "shared_ui_modules.mjs"), str(_ROOT)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


@pytest.mark.parametrize("prefix", ["format:", "live:", "moment:", "sort:", "table:"])
def test_the_harness_covers_each_part(run, prefix) -> None:
    got = {k: v for k, v in run["cases"].items() if k.startswith(prefix)}
    assert got, f"no {prefix} case ran: {sorted(run['cases'])}"
    bad = [f for f in run["failures"] if f["name"].startswith(prefix)]
    assert all(got.values()) and not bad, json.dumps(bad[:4], indent=2, ensure_ascii=False)


def test_every_case_passes(run) -> None:
    assert not run["failures"], json.dumps(run["failures"][:6], indent=2, ensure_ascii=False)


def test_the_panel_starts_one_timer_and_stamps_each_snapshot() -> None:
    panel = (_WWW / "panel.js").read_text(encoding="utf-8")
    assert "m.startTicker(this.shadowRoot, () => this.isConnected)" in panel
    assert panel.count("snap._receivedAt = Date.now();") == 2
    # The device dialog: its sources strongest first, and its ages live.
    assert 'id: "object-detail-sources"' in panel and 'defaultSort: { key: "rssi", dir: "desc" }' in panel


def test_the_bluetooth_page_uses_the_one_format_and_live_ages() -> None:
    bt = (_WWW / "views" / "bluetooth.js").read_text(encoding="utf-8")
    assert "return LT.formatAge(sec);" in bt
    assert bt.count("LT.liveAgeOf(ctx, a.age_s)") == 3
    assert 'LT.liveAge(hold.at, t("Listening… {age}"))' in bt
    assert "since Start:" not in bt
