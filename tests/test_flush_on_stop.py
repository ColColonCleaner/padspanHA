# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Home Assistant doesn't unload integrations when it stops, so the
Forensics save and Traceback flush in async_unload_entry never ran on a
restart: up to 5 minutes of Forensics sessions and 30 s of Traceback lost."""

from __future__ import annotations

import inspect
from unittest.mock import AsyncMock, MagicMock

import pytest

import custom_components.padspan_ha as pkg
from custom_components.padspan_ha.const import DATA_ADAPTIVE, DATA_FORENSICS, DATA_TRACEBACK, DOMAIN


@pytest.mark.asyncio
async def test_stop_writes_forensics_and_traceback():
    fs, tb = MagicMock(), MagicMock()
    fs.async_save_if_due = AsyncMock()
    tb.async_flush = AsyncMock()
    hass = MagicMock()
    hass.data = {DOMAIN: {DATA_FORENSICS: fs, DATA_TRACEBACK: tb}}
    await pkg._async_flush_history(hass)
    fs.async_save_if_due.assert_awaited_once_with(force=True)
    tb.async_flush.assert_awaited_once()


def _adaptive_hass(counter):
    ad, co = MagicMock(), MagicMock()
    ad.async_save_periodic = AsyncMock()
    co._adaptive_save_counter = counter
    hass = MagicMock()
    hass.data = {DOMAIN: {DATA_ADAPTIVE: ad, "presence_coordinator": co}}
    return hass, ad, co


@pytest.mark.asyncio
async def test_stop_writes_adaptive_learning_when_observations_wait():
    # T0389: the coordinator saves each 20 observations, so a stop lost up to 19.
    hass, ad, co = _adaptive_hass(7)
    await pkg._async_flush_history(hass)
    ad.async_save_periodic.assert_awaited_once()
    assert co._adaptive_save_counter == 0


@pytest.mark.asyncio
async def test_stop_writes_nothing_when_no_observation_waits():
    hass, ad, _co = _adaptive_hass(0)
    await pkg._async_flush_adaptive(hass)
    ad.async_save_periodic.assert_not_awaited()


@pytest.mark.asyncio
async def test_no_store_and_a_failed_save_raise_nothing():
    hass = MagicMock()
    hass.data = {DOMAIN: {}}
    await pkg._async_flush_adaptive(hass)
    hass, ad, co = _adaptive_hass(3)
    ad.async_save_periodic = AsyncMock(side_effect=OSError("disk full"))
    await pkg._async_flush_adaptive(hass)
    assert co._adaptive_save_counter == 3


def test_unload_writes_adaptive_learning():
    assert "await _async_flush_adaptive(hass)" in inspect.getsource(pkg.async_unload_entry)


def test_setup_listens_for_home_assistant_stopping():
    src = inspect.getsource(pkg.async_setup_entry)
    assert "async_listen_once(EVENT_HOMEASSISTANT_STOP, _flush_on_stop)" in src
