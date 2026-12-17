# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""Websocket commands for each device's own strength at 1m (tx_strength.py).

The values live in the calibration store as "tx_1m": {"devices": {key: dBm}, "types": {type: dB}}, beside the points
they calibrate, so a backup and a factory reset take them as they take the points. A pinned device's value is worked
out from its pin and shown; the owner keeps it with a set, as ESPresense Companion's "Accept New Calibration" does
(Projects T0389).
"""

from __future__ import annotations

import math
from typing import Any

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant

from . import tx_strength as txs
from .const import (DATA_CALIBRATION, DATA_MODEL, DATA_SETTINGS, DEFAULT_PATH_LOSS_EXP, DEFAULT_REF_POWER, DOMAIN,
                    NOT_LOADED_MESSAGE)
from .ws_common import admin_if_enhanced_security, id_text

_DEVICE_1M = vol.Any(None, vol.All(vol.Coerce(float), vol.Range(min=txs.DEVICE_1M[0], max=txs.DEVICE_1M[1])))
_TYPE_DB = vol.Any(None, vol.All(vol.Coerce(float), vol.Range(min=-txs.TYPE_LIMIT_DB, max=txs.TYPE_LIMIT_DB)))


def _tx_1m(cal: Any) -> dict[str, Any]:
    v = cal.data.setdefault("tx_1m", {})
    v.setdefault("devices", {})
    v.setdefault("types", {})
    return v


def _settings(hass: HomeAssistant) -> tuple[float, float]:
    d = getattr(hass.data.get(DOMAIN, {}).get(DATA_SETTINGS), "data", None) or {}
    try:
        return float(d.get("ref_power", DEFAULT_REF_POWER)), float(d.get("path_loss_exp", DEFAULT_PATH_LOSS_EXP))
    except (TypeError, ValueError):
        return DEFAULT_REF_POWER, DEFAULT_PATH_LOSS_EXP


def _state(cal: Any) -> dict[str, Any]:
    v = (cal.data.get("tx_1m") or {}) if cal is not None else {}
    own = v.get("types") or {}
    return {"devices": dict(v.get("devices") or {}), "types": {t: own.get(t, d) for t, d in txs.TYPE_DB.items()},
            "type_defaults": dict(txs.TYPE_DB), "types_set": sorted(own)}


@websocket_api.websocket_command({"type": "padspan_ha/tx_strength_get"})
@websocket_api.async_response
async def ws_tx_strength_get(hass: HomeAssistant, connection, msg) -> None:
    """Each device's own value, and each type's amount (as set in the panel, else ESPresense's)."""
    connection.send_result(msg["id"], _state(hass.data.get(DOMAIN, {}).get(DATA_CALIBRATION)))


@websocket_api.websocket_command({"type": "padspan_ha/tx_strength_device_set", vol.Required("key"): id_text,
                                  vol.Required("rssi_1m"): _DEVICE_1M})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_tx_strength_device_set(hass: HomeAssistant, connection, msg) -> None:
    """A device's strength at 1m in dBm; null clears it, so the device takes its iBeacon's, type's or the house's."""
    cal = hass.data.get(DOMAIN, {}).get(DATA_CALIBRATION)
    if cal is None:
        connection.send_error(msg["id"], "not_loaded", NOT_LOADED_MESSAGE)
        return
    devices = _tx_1m(cal)["devices"]
    if msg["rssi_1m"] is None:
        devices.pop(msg["key"], None)
    else:
        devices[msg["key"]] = round(float(msg["rssi_1m"]), 1)
    await cal.store.async_save(cal.data)
    connection.send_result(msg["id"], _state(cal))


@websocket_api.websocket_command({"type": "padspan_ha/tx_strength_type_set", vol.Required("device_type"): vol.In(sorted(txs.TYPE_DB)),
                                  vol.Required("amount_db"): _TYPE_DB})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_tx_strength_type_set(hass: HomeAssistant, connection, msg) -> None:
    """A type's amount against the house's strength in dB; null gives it back its default."""
    cal = hass.data.get(DOMAIN, {}).get(DATA_CALIBRATION)
    if cal is None:
        connection.send_error(msg["id"], "not_loaded", NOT_LOADED_MESSAGE)
        return
    types = _tx_1m(cal)["types"]
    if msg["amount_db"] is None:
        types.pop(msg["device_type"], None)
    else:
        types[msg["device_type"]] = round(float(msg["amount_db"]), 1)
    await cal.store.async_save(cal.data)
    connection.send_result(msg["id"], _state(cal))


def pin_value(coord: Any, pin: dict[str, Any], readings: dict[str, float], house: float, n_exp: float,
              dev_h: float = 1.0) -> float | None:
    """A pinned device's strength at 1m from the receivers on its floor, at their distances from its pin."""
    fl = str(pin.get("floor_id") or "")
    z = (coord._floor_bases.get(fl, 0.0) + (float(pin["z_m"]) if isinstance(pin.get("z_m"), (int, float)) else dev_h))
    dist, recv = {}, {}
    for s in readings:
        pos = coord._scanner_positions.get(s)
        if not pos or pos[2] != fl:
            continue
        dz = coord._scanner_abs_z.get(s, 2.4) - z
        dist[s] = math.sqrt((float(pin["x_m"]) - pos[0]) ** 2 + (float(pin["y_m"]) - pos[1]) ** 2 + dz * dz)
        fit = (coord._pl_fits or {}).get(s) or {}
        recv[s] = (float(fit.get("rssi_1m", house)), float(fit.get("n", n_exp)))
    return txs.from_pin(readings, dist, recv, house)


@websocket_api.websocket_command({"type": "padspan_ha/tx_strength_from_pin", vol.Required("key"): id_text})
@websocket_api.async_response
async def ws_tx_strength_from_pin(hass: HomeAssistant, connection, msg) -> None:
    """A pinned device's strength at 1m, worked out from what its receivers read now at their distances from its pin.
    Shown, not kept: the owner keeps it with tx_strength_device_set."""
    dom = hass.data.get(DOMAIN, {})
    coord, mdl = dom.get("presence_coordinator"), dom.get(DATA_MODEL)
    key = msg["key"]
    pin = ((mdl.beacon_positions_m() if mdl is not None else {}) or {}).get(key)
    if coord is None or not isinstance(pin, dict) or not isinstance(pin.get("x_m"), (int, float)):
        connection.send_result(msg["id"], {"rssi_1m": None, "why": "not_pinned"})
        return
    # The smoothed readings are kept under the address the solve used (an iBeacon's is its key).
    addr = (getattr(coord, "_kalman_addr_key", {}) or {}).get(key, key)
    readings = dict((getattr(coord, "_ema_rssi", {}) or {}).get(addr) or {})
    house, n_exp = _settings(hass)
    v = pin_value(coord, pin, readings, house, n_exp)
    connection.send_result(msg["id"], {"rssi_1m": v, "why": None if v is not None else "too_few_receivers",
                                       "receivers": len(readings)})


HANDLERS = (ws_tx_strength_get, ws_tx_strength_device_set, ws_tx_strength_type_set, ws_tx_strength_from_pin)
