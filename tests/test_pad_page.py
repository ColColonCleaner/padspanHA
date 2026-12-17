# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The private numbers page (server/pad_report/pad.js), RUN in node (tests/js/pad_page.mjs, T0389).

The page is plain JavaScript, so it runs on every machine with node; the digest that builds its numbers
(test_pad_digest.py) runs only on Linux, because its safe writes need POSIX owners, modes and O_NOFOLLOW.
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SRV = ROOT / "server" / "pad_report"
if not (SRV / "pad.js").exists():
    pytest.skip("no server/ in this tree (the Bright derivation carries none)", allow_module_level=True)


def _page_run() -> dict:
    """tests/js/pad_page.mjs runs pad.js on stand-ins for index.php's elements, with the model served."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    r = subprocess.run([node, str(ROOT / "tests" / "js" / "pad_page.mjs"), str(ROOT)], capture_output=True, text=True,
                       encoding="utf-8", timeout=60)
    out = json.loads([ln for ln in r.stdout.splitlines() if ln.startswith("{")][-1])
    assert not out["failures"], out
    return out["cases"]


def test_the_page_words_and_colours_a_shift_by_its_direction():
    """"shift:": a tile above or below normal says so, blue the good way and orange the bad way. A mutant that
    colours by state alone fails it. The colours themselves are pad.css's."""
    assert [k for k, v in _page_run().items() if k.startswith("shift:") and v == "ok"]
    css = (SRV / "pad.css").read_text(encoding="utf-8")
    assert ".st.shift-good { color:var(--s1); }" in css and ".st.shift-bad { color:var(--serious); }" in css


def test_a_stale_model_is_never_shown_as_all_normal():
    """"stale:" and "fresh:": a model the build has not renewed is never "All normal": the pill and the attention box
    say how old it is, the tiles and the pill grey out, and the minute's check fetches it again; a current one says
    "All normal" and fetches nothing. A mutant on any of these fails it. What stays text: the digest's closing line,
    which no case draws."""
    cases = _page_run()
    assert [k for k in cases if k.startswith("stale:")] and [k for k in cases if k.startswith("fresh:")], cases
    js = (SRV / "pad.js").read_text(encoding="utf-8")
    assert 'isStale() ? `As of ${M.generated}' in js, "the digest's closing line too"
    css = (SRV / "pad.css").read_text(encoding="utf-8")
    assert ".tiles.stale { filter:grayscale(1); opacity:.55; }" in css and ".pill.stale { color:var(--muted); }" in css


def test_the_page_takes_launch_dates_from_the_markers_and_shows_the_sub_line():
    """"markers:" and "sub:": the growth chart's campaign comes from the model's markers.ranges, never from a date in
    the page, and a tile shows its sub line. A mutant that ignores the ranges, or drops the sub line, fails it."""
    cases = _page_run()
    assert [k for k in cases if k.startswith("markers:")] and [k for k in cases if k.startswith("sub:")], cases
    assert "Nov 4" not in (SRV / "pad.js").read_text(encoding="utf-8")
