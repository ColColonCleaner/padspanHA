"""The classic Overview's Floor spacing and L/R sliders move the floors in the drawn map.

The map projects each point through fabricFrame's iso(), which holds the floor
spacing and the L/R offset that it was built with. Each slider changed the value
and drew the map again through that same frame, so the floors stayed where they
were. The Live Tracker draws this map and these sliders while the Atlas is
Overview. Each slider now builds the frame again, and each map build tracks the
building's extent again, so a wider spacing also gets a taller frame (T0389).

tests/js/overview_floor_spacing.mjs renders the real Overview with one room on
each of two floors, fires each slider's input event, runs the deferred rebuild,
and measures the drawn rooms.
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
def ov() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    res = subprocess.run([_NODE, str(Path(__file__).parent / "js" / "overview_floor_spacing.mjs"), str(_WWW)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


@pytest.mark.parametrize("prefix", ["fresh:", "saved:", "slider:", "frame:", "lr:"])
def test_the_harness_covers_each_part(ov, prefix) -> None:
    got = {k: v for k, v in ov["cases"].items() if k.startswith(prefix)}
    assert got, f"no {prefix} case ran: {sorted(ov['cases'])}"
    bad = [f for f in ov["failures"] if f["name"].startswith(prefix)]
    assert all(got.values()) and not bad, json.dumps(bad[:4], indent=2, ensure_ascii=False)


def test_every_case_passes(ov) -> None:
    assert not ov["failures"], json.dumps(ov["failures"][:6], indent=2, ensure_ascii=False)
