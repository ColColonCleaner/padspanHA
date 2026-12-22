# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""padspan_ha/object_names (ws_objects.py): the stored name for each key the panel shows
with no live object, such as an ignored device (T0389)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace

from custom_components.padspan_ha import ws_objects as W
from custom_components.padspan_ha.const import DATA_DEVICE_REGISTRY, DATA_OBJECTS, DOMAIN


class _Store:
    def __init__(self, data: dict) -> None:
        self._d = {k.upper(): v for k, v in data.items()}

    def get(self, k: str):
        return self._d.get(k.upper())


class _Reg:
    def __init__(self, index: dict, devices: dict) -> None:
        self._i, self._d = index, devices

    def resolve(self, k: str):
        return self._i.get(k.upper())

    def get(self, pid: str):
        return self._d.get(pid)


_OBJ = _Store({"AA:BB:CC:DD:EE:01": {"label": "Climate - Deck"}})
_REG = _Reg({"AA:BB:CC:DD:EE:02": "pid2"}, {"pid2": {"label": "Climate - Freezer"}})


def test_the_object_label_wins() -> None:
    assert W.stored_name(_OBJ, _REG, "aa:bb:cc:dd:ee:01") == "Climate - Deck"


def test_a_ble_prefix_and_any_case_find_it() -> None:
    assert W.stored_name(_OBJ, _REG, "ble:AA:BB:CC:DD:EE:01") == "Climate - Deck"


def test_the_device_registry_label_comes_next() -> None:
    assert W.stored_name(_OBJ, _REG, "BLE:AA:BB:CC:DD:EE:02") == "Climate - Freezer"


def test_an_unknown_key_has_no_name() -> None:
    assert W.stored_name(_OBJ, _REG, "AA:BB:CC:DD:EE:99") is None
    assert W.stored_name(None, None, "AA:BB:CC:DD:EE:01") is None
    assert W.stored_name(_OBJ, _REG, "") is None


def test_the_command_returns_only_named_keys() -> None:
    hass = SimpleNamespace(data={DOMAIN: {DATA_OBJECTS: _OBJ, DATA_DEVICE_REGISTRY: _REG}})
    sent = {}
    conn = SimpleNamespace(send_result=lambda mid, res: sent.update(id=mid, res=res))
    handler = W.ws_object_names
    handler = getattr(handler, "__wrapped__", handler)
    out = handler(hass, conn, {"id": 7, "type": "padspan_ha/object_names",
                               "keys": ["AA:BB:CC:DD:EE:01", "BLE:AA:BB:CC:DD:EE:02", "AA:BB:CC:DD:EE:99"]})
    if asyncio.iscoroutine(out):
        asyncio.run(out)
    assert sent == {"id": 7, "res": {"names": {"AA:BB:CC:DD:EE:01": "Climate - Deck",
                                                 "BLE:AA:BB:CC:DD:EE:02": "Climate - Freezer"}}}
