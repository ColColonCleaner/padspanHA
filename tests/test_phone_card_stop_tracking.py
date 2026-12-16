"""The phone card's remove button has one name, "Stop tracking", in Basic and Advanced.

Basic named it "Unfollow", Advanced "Untrack", and the confirmation asks
"Stop tracking {name} and remove its label?". The button now uses the
dialog's words (T0389).
"""
from __future__ import annotations

import json
import pathlib
import re

_WWW = pathlib.Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_T_CALL = re.compile(r't\("((?:[^"\\]|\\.)*)"')


def _strings(rel: str) -> list[str]:
    text = (_WWW / rel).read_text(encoding="utf-8")
    return [json.loads('"' + m.group(1) + '"') for m in _T_CALL.finditer(text)]


def test_the_card_names_no_unfollow_or_untrack() -> None:
    # The card is one copy in views/phone_card.js, on Settings → Phone Tracking, since T0389.
    strings = _strings("views/phone_card.js") + _strings("views/training.js") + _strings("help_content.js")
    old = [s for s in strings if re.search(r"\b(Unfollow|Untrack|unfollow|untrack)\b", s)]
    assert not old, old
    # The button and the yes button of its question in the panel's dialog (views/ask.js, T0389): one name for both.
    assert _strings("views/phone_card.js").count("Stop tracking") == 2


def test_each_language_translates_stop_tracking() -> None:
    for lang in ("de", "fr", "nl"):
        keys: set[str] = set()
        for path in (_WWW / "i18n" / lang).glob("*.json"):
            keys.update(json.loads(path.read_text(encoding="utf-8")))
        assert "Stop tracking" in keys, lang
        assert not ({"Unfollow", "Untrack"} & keys), lang
