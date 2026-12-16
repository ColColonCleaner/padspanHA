# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""Buttons on the PadSpan device (instance.py, T0389): restart PadSpan, and start or stop an RSSI capture. Each does
what its Home Assistant action does (padspan_ha.restart, capture_start, capture_stop)."""

from __future__ import annotations

from typing import Any, Awaitable, Callable

from homeassistant.components.button import ButtonEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from .instance import async_restart, instance_device_info

CAPTURE_BUTTON_MINUTES = 60


async def _press_restart(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await async_restart(hass, entry.entry_id)


async def _press_capture_start(hass: HomeAssistant, entry: ConfigEntry) -> None:
    from homeassistant.exceptions import HomeAssistantError  # noqa: PLC0415
    from .ws_capture import CaptureError, async_start_capture  # noqa: PLC0415
    try:
        await async_start_capture(hass, minutes=CAPTURE_BUTTON_MINUTES, label="PadSpan device button")
    except CaptureError as err:
        raise HomeAssistantError(str(err)) from err


async def _press_capture_stop(hass: HomeAssistant, entry: ConfigEntry) -> None:
    from .ws_capture import _capture_store  # noqa: PLC0415
    cap = _capture_store(hass)
    if cap and cap.recording:
        await cap.async_stop("manual")


# key, name, icon, press, entity category, device class
BUTTONS: tuple[tuple[str, str, str, Callable[[HomeAssistant, ConfigEntry], Awaitable[None]], str, str | None], ...] = (
    ("restart", "Restart", "mdi:restart", _press_restart, "config", "restart"),
    ("capture_start", "Capture start", "mdi:record-rec", _press_capture_start, "diagnostic", None),
    ("capture_stop", "Capture stop", "mdi:stop", _press_capture_stop, "diagnostic", None),
)


def _category(name: str) -> Any:
    try:
        from homeassistant.const import EntityCategory  # noqa: PLC0415
        return EntityCategory(name)
    except (ImportError, ValueError):   # an older Home Assistant takes the plain value
        return name


def _device_class(name: str | None) -> Any:
    if name is None:
        return None
    try:
        from homeassistant.components.button import ButtonDeviceClass  # noqa: PLC0415
        return ButtonDeviceClass(name)
    except (ImportError, ValueError):   # an older Home Assistant takes the plain value
        return name


class PadSpanButton(ButtonEntity):
    """One button on the PadSpan device."""

    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry, key: str, name: str, icon: str,
                 press: Callable[[HomeAssistant, ConfigEntry], Awaitable[None]], category: str,
                 device_class: str | None) -> None:
        self.hass = hass
        self._entry = entry
        self._press = press
        self._attr_unique_id = f"{entry.entry_id}_button_{key}"
        self._attr_name = name
        self._attr_icon = icon
        self._attr_entity_category = _category(category)
        dc = _device_class(device_class)
        if dc is not None:
            self._attr_device_class = dc
        self._attr_device_info = instance_device_info(entry)

    async def async_press(self) -> None:
        await self._press(self.hass, self._entry)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([PadSpanButton(hass, entry, *b) for b in BUTTONS])
