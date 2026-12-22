"""A ratchet on the old UI paradigms in PadSpan's UI (T0389).

The fork moves PadSpan's UI to shared modules, page by page: views/data_table.js for tables, views/live_time.js for
ages, and more by the plan in Projects T0389. Each count below is the number of old-paradigm uses left in
www/padspan-ha (lib/ and vendor/ left out). A count above its cap means new code brought an old paradigm back:
use the shared module. A count below its cap means a page moved: lower the cap to the new count in the same commit,
so no page can go back.
"""
from __future__ import annotations

import re
from pathlib import Path

_WWW = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"

# name -> (regular expression, cap). Each cap is the count when this ratchet last moved.
CAPS: dict[str, tuple[str, int]] = {
    # A table built by hand, not by views/data_table.js sortableTable.
    "hand-built tables": (r'el\(\s*"table"|createElement\(\s*"table"\s*\)|<table\b', 1),
    # An age formatter of a view's own, not views/live_time.js formatAge.
    "own age formatters": (r'(?:function\s+(?:\w*[Aa]go\w*|fmtAge\w*|agoText|_ago)\s*\(|const\s+(?:\w*[Aa]go\w*|fmtAge\w*|agoText|_ago)\s*=\s*\()', 1),
    # The browser's blocking dialogs.
    "browser dialogs": (r'(?<![\w.])(?:alert|confirm|prompt)\s*\(', 0),
    # A hex colour written in a view's code. 4936 after the rebase onto upstream v0.38.364: upstream's own code adds a net
    # 154 (the new views scan_lineup.js, scan_correct.js, scan_rooms.js, figure_body.js and others, and edits to existing
    # views); 8 more are upstream lines that landed in views the fork had moved to tokens (follow.js, overview.js,
    # plan_viewer.js and others). The cap only drops from here.
    "hex colours in code": (r'#[0-9a-fA-F]{6}\b', 4936),
    # A full view redraw. 473 after the rebase onto upstream v0.38.364: upstream's own code adds a net 21 (scan_correct.js 9,
    # scan_lineup.js 9, and one each in held_objects.js, objects.js and settings.js).
    "full redraws": (r'\.renderRooms\s*\(\s*\)', 473),
    # An HTML escape of a file's own, not views/util_html.js esc: the "&amp;" it writes.
    # 1: panel.js's own esc, the original that util_html.js copies. The panel draws before any view module loads,
    # and a top-level await import would blank it on a failed load (tests/test_whats_new_card.py).
    "own HTML escapes": (r'["\']&amp;["\']', 1),
    # A point-in-outline test or a clamp of a file's own, not views/geom.js. The ones left stand in modules that import
    # nothing on purpose, or whose tests pin what they import: atlas_fit.js, atlas_forest.js, live_aboard_finish.js and
    # live_aboard_pieces.js; and the clamps of live_aboard_draft.js, _furniture.js, _pieces.js, _runs.js, _showcase.js,
    # _storey.js, _studio.js, wall_scale.js, figure_body.js, and room_controls.js's rounding one.
    "own inPoly copies": (r'function\s+inPoly\s*\(|const\s+inPoly\s*=\s*\([^)]*\)\s*=>\s*\{', 4),
    # 10 after the rebase onto upstream v0.38.364: its new views/figure_body.js holds one.
    "own clamp copies": (r'const\s+clamp\s*=\s*\([^)]*\)\s*=>\s*Math\.', 10),
}
# The shared modules themselves: each builds what the others must not build by hand.
_OWN = {"views/data_table.js", "views/live_time.js", "views/ask.js", "views/util_html.js", "views/colour_tokens.js",
        "views/geom.js"}


# A whole line that is a comment: a // line, or a line inside a /* */ block that starts with * or /*. A comment that
# names an old paradigm ("in place of the browser's confirm()") is not one.
_COMMENT_LINE = re.compile(r"^\s*(?://|/\*|\*).*$", re.M)


def _sources() -> dict[str, str]:
    out = {}
    for p in sorted(_WWW.rglob("*.js")):
        rel = p.relative_to(_WWW).as_posix()
        if rel.startswith(("lib/", "vendor/")) or rel in _OWN:
            continue
        out[rel] = _COMMENT_LINE.sub("", p.read_text(encoding="utf-8"))
    return out


def _count(rx: str) -> tuple[int, dict[str, int]]:
    r = re.compile(rx)
    per = {f: len(r.findall(s)) for f, s in _sources().items()}
    return sum(per.values()), {f: n for f, n in per.items() if n}


def test_no_old_paradigm_comes_back() -> None:
    risen = []
    for name, (rx, cap) in CAPS.items():
        n, per = _count(rx)
        if n > cap:
            top = sorted(per.items(), key=lambda kv: -kv[1])[:6]
            risen.append(f"{name}: {n} > cap {cap}. Use the shared module. Most: {top}")
    assert not risen, "\n".join(risen)


def test_each_cap_is_the_current_count() -> None:
    lower = [f"{name}: {_count(rx)[0]} < cap {cap}: lower the cap in tests/test_ui_paradigm_ratchet.py"
             for name, (rx, cap) in CAPS.items() if _count(rx)[0] < cap]
    assert not lower, "\n".join(lower)


def test_the_patterns_catch_what_they_name() -> None:
    samples = {
        "hand-built tables": 'el("table", {})',
        "own age formatters": "function fmtAgo(s){",
        "browser dialogs": 'if (!confirm("Delete?")) return;',
        "hex colours in code": 'style: "color:#52b788"',
        "full redraws": "ctx.actions.renderRooms();",
        "own HTML escapes": 'String(s).replace(/&/g, "&amp;")',
        "own inPoly copies": "const inPoly = (x, y, P) => {",
        "own clamp copies": "const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));",
    }
    for name, text in samples.items():
        assert re.search(CAPS[name][0], text), name
    assert not re.search(CAPS["browser dialogs"][0], "ctx.actions.confirm(x); window.myalert(1)")
