"""The Lights map frame in 2D Map Mode (views/iso_lights.js fabricFrame with flat=True).

tests/js/lights_flat_frame.mjs builds the frame with no DOM. Here: each case passes.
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
def frame() -> dict:
    if _NODE is None:
        pytest.skip("node is not installed")
    args = [_NODE, str(Path(__file__).parent / "js" / "lights_flat_frame.mjs"), str(_WWW)]
    res = subprocess.run(args, capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, f"the harness itself failed:\n{res.stderr[-3000:]}"
    return json.loads(lines[-1])


def test_every_case_passes(frame) -> None:
    assert len(frame["cases"]) >= 8, sorted(frame["cases"])
    assert all(frame["cases"].values()) and not frame["failures"], json.dumps(frame["failures"][:4], indent=2)
