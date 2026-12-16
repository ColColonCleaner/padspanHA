# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""One HTML escape for PadSpan's UI, views/util_html.js (T0389, Plan step 4).

The views kept their own escape copies, and most wrote String(s || ""): the number 0 became an empty text, so a
count of 0 showed blank. Most also left ' as it was. The shared esc keeps 0 and escapes & < > " and '. Each copy
that the module replaced is now an alias of it, and the ratchet caps the copies left.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

_ROOT = Path(__file__).resolve().parents[1]
_VIEWS = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"
_NODE = shutil.which("node")


@pytest.mark.skipif(_NODE is None, reason="node is not installed")
def test_the_escape_keeps_zero_and_escapes_each_markup_character() -> None:
    script = (
        "import { pathToFileURL } from 'node:url';\n"
        f"const U = await import(pathToFileURL({json.dumps(str(_VIEWS / 'util_html.js'))}).href);\n"
        "console.log(JSON.stringify([U.esc(0), U.esc(null), U.esc(undefined), U.esc(`<a href=\"x\" title='y'>&</a>`), U.esc(12.5)]));\n"
    )
    res = subprocess.run([_NODE, "--input-type=module", "-e", script], capture_output=True, text=True,
                         encoding="utf-8", timeout=60)
    assert res.returncode == 0, res.stderr[-2000:]
    got = json.loads(res.stdout.strip().splitlines()[-1])
    assert got == ["0", "", "", "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;", "12.5"], got


def test_the_replaced_copies_are_aliases() -> None:
    for name, alias in (("bluetooth.js", "const _escSvg = escHtml;"), ("busy_times.js", "const _esc = escHtml;"),
                        ("follow.js", "const _esc = escHtml;"), ("plan_viewer.js", "const _esc = escHtml;"),
                        ("maps.js", "const _escSVG = escHtml;")):
        src = (_VIEWS / name).read_text(encoding="utf-8")
        assert alias in src, name
        assert "util_html.js" in src, name
    for name, n in (("calibration.js", 2), ("overview.js", 2)):
        assert (_VIEWS / name).read_text(encoding="utf-8").count("const _esc = escHtml;") == n, name


def test_no_copy_writes_or_empty() -> None:
    # The copy that turned 0 into "": String(s || "") or String(s||"") before an &amp; replace.
    bad = re.compile(r'String\(\s*\w+\s*\|\|\s*""\s*\)\s*\.replace\(/&/g')
    for name in ("bluetooth.js", "busy_times.js", "calibration.js", "follow.js", "maps.js", "overview.js", "plan_viewer.js"):
        assert not bad.search((_VIEWS / name).read_text(encoding="utf-8")), name
