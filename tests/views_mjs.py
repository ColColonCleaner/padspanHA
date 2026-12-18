# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Copy panel view modules into a folder as .mjs files that node runs as they are (T0389).

A view imports a sibling as `./name.js${new URL(import.meta.url).search}`, which the panel needs for its cache stamp.
Node, given a copy outside the panel, needs `./name.mjs`. Each harness kept its own list of the siblings to rewrite,
so a view that gained a required import (util_html.js, the one HTML escape) broke every harness that missed it.
Here one rule rewrites every sibling import, and the shared modules that views require always come along. An import
of a module that is not copied still fails at run time, into its own .catch() where the view has one, as before.
"""

from __future__ import annotations

import re
from pathlib import Path

VIEWS = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha" / "views"

# The shared modules that a view imports with no .catch(): copied with every set.
ALWAYS = ("util_html", "geom")

_SIBLING = re.compile(r"\./([\w-]+)\.js\$\{new URL\(import\.meta\.url\)\.search\}")


def as_mjs(src: str) -> str:
    """The module's text with each sibling import pointed at its .mjs copy."""
    return _SIBLING.sub(r"./\1.mjs", src)


def copy_views(dest: Path, names) -> None:
    """Write each named view, and each module in ALWAYS, to dest as <name>.mjs."""
    for name in dict.fromkeys([*names, *ALWAYS]):
        src = (VIEWS / f"{name}.js").read_text(encoding="utf-8")
        (dest / f"{name}.mjs").write_text(as_mjs(src), encoding="utf-8")
