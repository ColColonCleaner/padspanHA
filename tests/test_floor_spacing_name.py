"""The control that sets how far apart the floors are drawn has one name, "Floor spacing".

Overview named it "Gap:", and Calibration, Mapping, the Atlas and Traceback named
it "Spacing". Pure Live's own slider said "Gap:" in its template text. "Floor
spacing" is the most descriptive name in use (T0389).
"""
from __future__ import annotations

import json
import pathlib
import re

_WWW = pathlib.Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_T_CALL = re.compile(r't\("((?:[^"\\]|\\.)*)"')
_OLD_NAME = re.compile(r"\bGAP\b|(?<!FLOOR )\bSPACING\b|\bGap\b|(?<!Floor )\bSpacing\b")
_LABEL_FILES = ("views/overview.js", "views/calibration.js", "views/maps.js", "views/lights_map.js", "views/traceback.js")


def _strings(path: pathlib.Path) -> list[str]:
    return [json.loads('"' + m.group(1) + '"') for m in _T_CALL.finditer(path.read_text(encoding="utf-8"))]


def test_no_panel_string_names_the_control_gap_or_spacing() -> None:
    found = []
    for path in sorted(_WWW.rglob("*.js")):
        for s in _strings(path):
            if _OLD_NAME.search(s):
                found.append(f"{path.relative_to(_WWW)}: {s[:80]}")
    assert not found, found


_RAW_LABEL = re.compile(r">\s*(?:Gap|Spacing|GAP|SPACING):?\s*<")


def test_no_template_label_names_the_control_gap_or_spacing() -> None:
    # Pure Live writes its labels as template text, not through t(): its slider said "Gap:".
    found = []
    for path in sorted(_WWW.rglob("*.js")):
        for m in _RAW_LABEL.finditer(path.read_text(encoding="utf-8")):
            found.append(f"{path.relative_to(_WWW)}: {m.group(0)}")
    assert not found, found
    assert _RAW_LABEL.search("<span>Gap:</span>") and not _RAW_LABEL.search("<span>Floor spacing:</span>")


def test_pure_live_labels_its_slider_floor_spacing() -> None:
    assert "<span>Floor spacing:</span>" in (_WWW / "views" / "purelive.js").read_text(encoding="utf-8")


def test_each_floor_map_labels_its_slider_floor_spacing() -> None:
    for rel in _LABEL_FILES:
        strings = _strings(_WWW / rel)
        assert any(s in ("Floor spacing", "Floor spacing:") for s in strings), rel


def test_each_language_keeps_a_translation_for_the_new_name() -> None:
    for lang in ("de", "fr", "nl"):
        keys: set[str] = set()
        for path in (_WWW / "i18n" / lang).glob("*.json"):
            keys.update(json.loads(path.read_text(encoding="utf-8")))
        assert "Floor spacing:" in keys, lang
        assert not ({"Gap:", "Spacing:"} & keys), lang


def test_the_old_names_fail_the_check() -> None:
    for old in ("Gap:", "Spacing:", "Spacing", "GAP — How far", "SPACING — How far", "keeps Spacing, L / R"):
        assert _OLD_NAME.search(old), old
    for new in ("Floor spacing:", "FLOOR SPACING — How far", "keeps Floor spacing, L / R", "letter-spacing", "Coverage gap found"):
        assert not _OLD_NAME.search(new), new
