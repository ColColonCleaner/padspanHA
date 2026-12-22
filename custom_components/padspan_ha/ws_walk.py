# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""Websocket commands of the AR walk (T0389).

A walk is one WalkSession (walk_session.py) in memory. `walk_start` opens it and hands the Bluetooth recorder's stream of the
walking beacon's advertisements to it (bluetooth_live.py add_walk_sink). The page then sends the phone's clock exchanges, the
camera's poses and the alignment as two pins; `walk_preview` shows what a save would store, `walk_save` stores it in the
calibration store (async_add_ar_walk), and `walk_undo` takes a saved walk out again by its id. Registration stays in websocket.py.
"""

from __future__ import annotations

import json
import logging
import os
import time
from typing import Any, Callable

import voluptuous as vol
from homeassistant.components import websocket_api
from homeassistant.core import HomeAssistant

from . import walk_track as WT
from .bluetooth_live import get_bluetooth_live
from .calibration_store import mapped_floor_bases, mapped_floor_rooms, place_floor
from .const import DOMAIN
from .solve_geometry import room_from_geometry
from .walk_session import WalkSession
from .ws_common import admin_if_enhanced_security

_LOGGER = logging.getLogger(__name__)

MAX_ADDRESSES = 24
PREVIEW_POINTS = 3000         # the points that a preview returns at most; a save stores all of them
SCAN_DIR = "padspan_ha_walk_scans"   # in the config folder: one JSON file for each scan that a phone sends
SCAN_KEEP = 30                # the newest files kept
SCAN_MAX_BYTES = 1_000_000    # the size of one record at most
_PAIR = vol.All([vol.Coerce(float)], vol.Length(min=2, max=2))


class _Entry:
    def __init__(self, session: WalkSession, stop: Callable[[], None], device_id: str) -> None:
        self.session, self.stop, self.device_id, self.started = session, stop, device_id, time.time()


def _hub(hass: HomeAssistant) -> dict[str, _Entry]:
    return hass.data.setdefault(DOMAIN, {}).setdefault("walks", {})


def _drop(hass: HomeAssistant, walk_id: str) -> None:
    entry = _hub(hass).pop(walk_id, None)
    if entry is not None:
        try:
            entry.stop()
        except Exception:  # noqa: BLE001 - a stopped recorder is not an error
            _LOGGER.debug("walk %s: the recorder was already stopped", walk_id)


def _get(hass: HomeAssistant, walk_id: str) -> _Entry:
    entry = _hub(hass).get(str(walk_id))
    if entry is None:
        raise WT.WalkError("no_walk", "This walk is not open (it ended, or Home Assistant restarted).")
    return entry


def floor_fn_for(store: Any) -> Callable[[float, float, float], "tuple[str, str, float]"]:
    """The floor of a place for WalkSession.preview: (the floor whose rooms hold the place's x and y, the floor that the height
    alone names, the base to count the device's height from). A place that no room holds names no floor, so the cell is dropped."""
    bases = mapped_floor_bases(store) or {}
    rooms = mapped_floor_rooms(store, bases) if bases else {}

    def fn(x: float, y: float, z: float) -> "tuple[str, str, float]":
        if not bases:
            return "", "", 0.0
        by_height, _ = place_floor(bases, {}, z, x, y, {})
        held = [f for f in bases if f in rooms and room_from_geometry({str(i): g for i, g in enumerate(rooms[f])}, x, y, f)]
        if not held:
            return "", by_height, 0.0
        by_rooms, base = place_floor({f: bases[f] for f in held}, {}, z, x, y, {})
        return by_rooms, by_height, base

    return fn


async def _cal_store(hass: HomeAssistant) -> Any:
    from .ws_calibration import _get_cal_store  # noqa: PLC0415
    return await _get_cal_store(hass)


async def _preview(hass: HomeAssistant, entry: _Entry, latency_s: float) -> dict[str, Any]:
    store = await _cal_store(hass)
    return entry.session.preview(floor_fn_for(store), latency_s)


def _fail(connection: Any, msg: dict[str, Any], err: Exception) -> None:
    code = err.code if isinstance(err, WT.WalkError) else "walk_failed"
    connection.send_error(msg["id"], code, str(err))


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_start",
    vol.Required("addresses"): vol.All([str], vol.Length(min=1, max=MAX_ADDRESSES)),
    vol.Optional("device_id", default=""): str,
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_start(hass: HomeAssistant, connection, msg) -> None:
    """Open a walk for the walking beacon's addresses. A walk still open from before is closed first."""
    live = get_bluetooth_live(hass)
    if live is None or not hasattr(live, "add_walk_sink"):
        connection.send_error(msg["id"], "no_live", "The Bluetooth recorder is not running.")
        return
    for wid in list(_hub(hass)):                    # one walk at a time: the receivers' stream is one stream
        _drop(hass, wid)
    walk_id = f"ar_{os.urandom(4).hex()}"
    session = WalkSession(walk_id, frozenset(msg["addresses"]))
    _hub(hass)[walk_id] = _Entry(session, live.add_walk_sink(session.add_address_reading), str(msg.get("device_id", ""))[:80])
    connection.send_result(msg["id"], {"walk_id": walk_id, "server_time": time.time()})


@websocket_api.websocket_command({"type": "padspan_ha/walk_ping"})
@websocket_api.async_response
async def ws_walk_ping(hass: HomeAssistant, connection, msg) -> None:
    """The server's clock, for the phone's clock exchange."""
    connection.send_result(msg["id"], {"server_time": time.time()})


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_addresses",
    vol.Required("walk_id"): str,
    vol.Required("addresses"): vol.All([str], vol.Length(min=1, max=MAX_ADDRESSES)),
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_addresses(hass: HomeAssistant, connection, msg) -> None:
    """The beacon's addresses as the panel sees them now (a rotating address changes during a long walk)."""
    try:
        entry = _get(hass, msg["walk_id"])
    except WT.WalkError as e:
        _fail(connection, msg, e)
        return
    entry.session.addresses = frozenset(str(a).upper() for a in msg["addresses"])
    connection.send_result(msg["id"], {"ok": True, "stats": entry.session.stats()})


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_clock",
    vol.Required("walk_id"): str,
    vol.Required("exchanges"): vol.All([vol.All([vol.Coerce(float)], vol.Length(min=3, max=3))], vol.Length(min=1, max=200)),
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_clock(hass: HomeAssistant, connection, msg) -> None:
    """The phone's clock exchanges (phone time at send, server time, phone time at receive): the offset of the two clocks."""
    try:
        offset = _get(hass, msg["walk_id"]).session.set_clock([tuple(e) for e in msg["exchanges"]])
    except WT.WalkError as e:
        _fail(connection, msg, e)
        return
    connection.send_result(msg["id"], {"offset_s": offset})


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_poses",
    vol.Required("walk_id"): str,
    vol.Required("poses"): vol.All(list, vol.Length(max=5000)),
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_poses(hass: HomeAssistant, connection, msg) -> None:
    """A batch of the camera's poses: {t, ax, ay, az, ok}, in the phone's clock and the camera's frame."""
    try:
        entry = _get(hass, msg["walk_id"])
    except WT.WalkError as e:
        _fail(connection, msg, e)
        return
    kept = entry.session.add_poses(msg["poses"])
    connection.send_result(msg["id"], {"kept": kept, "stats": entry.session.stats()})


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_pins",
    vol.Required("walk_id"): str,
    vol.Required("p1"): _PAIR, vol.Required("q1"): _PAIR, vol.Required("p2"): _PAIR, vol.Required("q2"): _PAIR,
    vol.Required("z_base"): vol.Coerce(float),
    vol.Optional("floor_y", default=0.0): vol.Coerce(float),
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_pins(hass: HomeAssistant, connection, msg) -> None:
    """The alignment of the camera's frame with the house's: two points of the camera (p) and of the plan (q)."""
    try:
        entry = _get(hass, msg["walk_id"])
        entry.session.set_pins(tuple(msg["p1"]), tuple(msg["q1"]), tuple(msg["p2"]), tuple(msg["q2"]), msg["z_base"], msg.get("floor_y", 0.0))
    except WT.WalkError as e:
        _fail(connection, msg, e)
        return
    connection.send_result(msg["id"], {"ok": True})


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_check_pin",
    vol.Required("walk_id"): str, vol.Required("p"): _PAIR, vol.Required("q"): _PAIR,
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_check_pin(hass: HomeAssistant, connection, msg) -> None:
    """A later pin at a known spot: how far the camera's path has drifted there, in metres."""
    try:
        drift = _get(hass, msg["walk_id"]).session.add_check_pin(tuple(msg["p"]), tuple(msg["q"]))
    except WT.WalkError as e:
        _fail(connection, msg, e)
        return
    connection.send_result(msg["id"], {"drift_m": round(drift, 3)})


def _summary(res: dict[str, Any]) -> dict[str, Any]:
    pts = res["points"]
    return {"points": [{"x_m": p["x_m"], "y_m": p["y_m"], "z_m": p["z_m"], "n": p["n_samples"], "floor_id": p["floor_id"]} for p in pts[:PREVIEW_POINTS]],
            "count": len(pts), "drift_m": res["drift_m"], "flags": res["flags"], "stats": res["stats"]}


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_preview",
    vol.Required("walk_id"): str,
    vol.Optional("latency_s", default=0.0): vol.All(vol.Coerce(float), vol.Range(min=-1.0, max=3.0)),
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_preview(hass: HomeAssistant, connection, msg) -> None:
    """What a save would store: the points, the drift at the check pins, and what was dropped. Writes nothing."""
    try:
        res = await _preview(hass, _get(hass, msg["walk_id"]), msg.get("latency_s", 0.0))
    except WT.WalkError as e:
        _fail(connection, msg, e)
        return
    connection.send_result(msg["id"], _summary(res))


@websocket_api.websocket_command({
    "type": "padspan_ha/walk_save",
    vol.Required("walk_id"): str,
    vol.Optional("latency_s", default=0.0): vol.All(vol.Coerce(float), vol.Range(min=-1.0, max=3.0)),
})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_save(hass: HomeAssistant, connection, msg) -> None:
    """Store the walk's points in the calibration store and close the walk. Undo is walk_undo with the same id."""
    try:
        entry = _get(hass, msg["walk_id"])
        res = await _preview(hass, entry, msg.get("latency_s", 0.0))
        store = await _cal_store(hass)
        saved = await store.async_add_ar_walk(msg["walk_id"], res["points"], device_id=entry.device_id)
    except (WT.WalkError, ValueError) as e:
        _fail(connection, msg, e)
        return
    _drop(hass, msg["walk_id"])
    coord = hass.data.get(DOMAIN, {}).get("presence_coordinator")
    if coord is not None and hasattr(coord, "heldout_rerun"):
        coord.heldout_rerun()
    _LOGGER.info("AR walk saved: %s points=%d outside=%d", msg["walk_id"], saved["added"], res["flags"]["outside"])
    connection.send_result(msg["id"], {**saved, "flags": res["flags"], "drift_m": res["drift_m"]})


def _write_scan(folder: str, text: str) -> str:
    """Write one scan record into the folder and drop the oldest files beyond SCAN_KEEP. Returns the file's name."""
    os.makedirs(folder, exist_ok=True)
    name = f"{time.strftime('%Y%m%d-%H%M%S')}-{os.urandom(2).hex()}.json"
    with open(os.path.join(folder, name), "w", encoding="utf-8") as fh:
        fh.write(text)
    files = sorted(f for f in os.listdir(folder) if f.endswith(".json"))
    for old in files[:-SCAN_KEEP]:
        os.remove(os.path.join(folder, old))
    return name


@websocket_api.websocket_command({"type": "padspan_ha/walk_scan_log", vol.Required("record"): dict})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_scan_log(hass: HomeAssistant, connection, msg) -> None:
    """Keep the record of one scan (the camera's depth samples, the planes, the guess and the fit) as a file, so that a real scan can be
    replayed offline when the place or the turn that it gave is wrong."""
    text = json.dumps(msg["record"], separators=(",", ":"))
    if len(text) > SCAN_MAX_BYTES:
        connection.send_error(msg["id"], "too_large", "The scan record is too large.")
        return
    name = await hass.async_add_executor_job(_write_scan, hass.config.path(SCAN_DIR), text)
    connection.send_result(msg["id"], {"saved": name})


@websocket_api.websocket_command({"type": "padspan_ha/walk_cancel", vol.Required("walk_id"): str})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_cancel(hass: HomeAssistant, connection, msg) -> None:
    """Close a walk without saving it. A walk that is not open is not an error."""
    _drop(hass, msg["walk_id"])
    connection.send_result(msg["id"], {"ok": True})


@websocket_api.websocket_command({"type": "padspan_ha/walk_undo", vol.Required("walk_id"): str})
@websocket_api.async_response
@admin_if_enhanced_security
async def ws_walk_undo(hass: HomeAssistant, connection, msg) -> None:
    """Take one saved walk's points out of the calibration store, and only those."""
    store = await _cal_store(hass)
    removed = await store.async_remove_ar_walk(msg["walk_id"])
    connection.send_result(msg["id"], {"removed": removed})
