"""A device's display name takes the name set in Home Assistant before the integration's name.

Phone discovery (ws_companion.py) and the tag auto-follow (tag_integration.py)
read `device.name` first, so a phone named "Phone - Daniel" in Home Assistant
showed and saved as its model, "SM-S938U". Every other reader puts
`name_by_user` first (T0389).
"""
from __future__ import annotations

import pathlib
import re

_PKG = pathlib.Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha"
_REVERSED = re.compile(r"\b(\w+)\.name or \1\.name_by_user\b")


def test_no_reader_puts_the_integration_name_first() -> None:
    found = []
    for path in sorted(_PKG.rglob("*.py")):
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if _REVERSED.search(line):
                found.append(f"{path.relative_to(_PKG)}:{n}: {line.strip()}")
    assert not found, found


def test_the_check_bites() -> None:
    assert _REVERSED.search('device_name = device.name or device.name_by_user or ""')
    assert not _REVERSED.search('device_name = device.name_by_user or device.name or ""')
