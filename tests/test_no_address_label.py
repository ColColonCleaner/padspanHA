# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""A label that is only a Bluetooth address is never saved. Both label stores
skip such a save with no error and no change, so a label the device already
holds stays."""

from __future__ import annotations

from collections import OrderedDict
from unittest.mock import AsyncMock, MagicMock

import pytest

from custom_components.padspan_ha.device_registry import DeviceRegistry
from custom_components.padspan_ha.object_store import ObjectStore, is_address_label

ADDR = "F0:D5:7D:76:56:09"


def _object_store() -> ObjectStore:
    store = ObjectStore.__new__(ObjectStore)
    store.hass = MagicMock()
    store._store = AsyncMock()
    store._store.async_save = AsyncMock()
    store._data = {}
    return store


def _registry() -> DeviceRegistry:
    reg = DeviceRegistry.__new__(DeviceRegistry)
    reg.hass = MagicMock()
    reg._store = MagicMock()
    reg._store.async_save = AsyncMock()
    reg._devices, reg._index = {}, {}
    reg._ephemeral = OrderedDict()
    reg._dirty = False
    return reg


def test_is_address_label():
    for text in (ADDR, ADDR.lower(), ADDR.replace(":", "-"), f"  {ADDR} "):
        assert is_address_label(text), text
    for text in ("Climate - AC Condenser", "", None, "F0:D5:7D:76:56", f"{ADDR} kitchen"):
        assert not is_address_label(text), text


@pytest.mark.asyncio
async def test_the_object_store_skips_an_address_label():
    store = _object_store()
    await store.async_set(ADDR, ADDR)
    assert store.get(ADDR) is None
    store._store.async_save.assert_not_awaited()


@pytest.mark.asyncio
async def test_the_object_store_keeps_the_old_label_on_an_address_save():
    store = _object_store()
    await store.async_set(ADDR, "Freezer meter")
    await store.async_set(ADDR, ADDR.lower())
    assert store.get_label(ADDR) == "Freezer meter"


@pytest.mark.asyncio
async def test_the_object_store_saves_a_name():
    store = _object_store()
    await store.async_set(ADDR, "Climate - AC Condenser")
    assert store.get_label(ADDR) == "Climate - AC Condenser"


@pytest.mark.asyncio
async def test_the_device_registry_skips_an_address_label():
    reg = _registry()
    pid = reg.resolve_or_create(ADDR, kind="mac", persist=True)
    await reg.async_set_label(pid, "Freezer meter")
    await reg.async_set_label(pid, ADDR)
    assert reg.get_label(pid) == "Freezer meter"


@pytest.mark.asyncio
async def test_the_device_registry_still_clears_a_label():
    reg = _registry()
    pid = reg.resolve_or_create(ADDR, kind="mac", persist=True)
    await reg.async_set_label(pid, "Freezer meter")
    await reg.async_set_label(pid, "")
    assert reg.get_label(pid) is None
