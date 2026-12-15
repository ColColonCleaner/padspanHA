# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""Receivers as pinned beacons (setting `receiver_beacons`).

A receiver that also transmits gives every other receiver a fixed anchor. Each
such receiver sends one iBeacon: RECEIVER_BEACON_UUID, a major equal to
RECEIVER_BEACON_MAJOR_BASE plus the third octet from the end of its own
Bluetooth address, and a minor equal to that address's last two octets. A
fixed major of 1 gave two kiosks one beacon, because their addresses end in
the same two octets (94:08:53:2A:FF:06 and 80:30:49:CD:FF:06, Projects T0389). The advertisement's own address cannot name the receiver:
a non-connectable advertisement goes out from a non-resolvable random address
(BlueZ doc/mgmt-api.txt, Add Advertising). PadSpan keys an iBeacon as
`ibeacon:<uuid>:<major>:<minor>`, so the major and the minor find the receiver.

Each placed receiver becomes a pin at its own position, as if pinned in Beacon
Tune. The pins feed the same paths as an owner's pin: the room a pinned beacon
holds, and the `[auto]` calibration points (presence_coordinator.py). A pin the
owner set for the same key wins. Two receivers that share a key, the last three
octets of their addresses, give no pin, because the beacon could be either one.

Pure: no Home Assistant dependency.
"""

from __future__ import annotations

import re
import struct
from collections.abc import Callable
from typing import Any

RECEIVER_BEACON_UUID = "fde3b150-2f64-43ba-aee9-867f75ee4a6f"
RECEIVER_BEACON_MAJOR_BASE = 0x0100
RECEIVER_BEACON_TX_POWER = -59      # dBm at 1 m, the usual iBeacon calibration byte

_MAC = re.compile(r"^([0-9A-Fa-f]{2}[:-]){5}[0-9A-Fa-f]{2}$")


def receiver_minor(source: Any) -> int | None:
    """The iBeacon minor for a receiver: its address's last two octets, or None for a source that is no address."""
    s = str(source or "")
    if not _MAC.match(s):
        return None
    octets = re.split(r"[:-]", s)
    return int(octets[4] + octets[5], 16)


def receiver_major(source: Any) -> int | None:
    """The iBeacon major for a receiver: RECEIVER_BEACON_MAJOR_BASE plus its address's third octet from the end,
    or None for a source that is no address."""
    s = str(source or "")
    if not _MAC.match(s):
        return None
    return RECEIVER_BEACON_MAJOR_BASE + int(re.split(r"[:-]", s)[3], 16)


def receiver_beacon_key(source: Any) -> str | None:
    """PadSpan's object key for the iBeacon that this receiver sends."""
    minor = receiver_minor(source)
    if minor is None:
        return None
    return f"ibeacon:{RECEIVER_BEACON_UUID}:{receiver_major(source)}:{minor}"


def receiver_beacon_adv_data(source: Any) -> bytes:
    """The advertising data that a receiver sends: one manufacturer AD structure in Apple's iBeacon form."""
    minor = receiver_minor(source)
    if minor is None:
        raise ValueError(f"not a Bluetooth address: {source!r}")
    body = (bytes([0x4C, 0x00, 0x02, 0x15]) + bytes.fromhex(RECEIVER_BEACON_UUID.replace("-", ""))
            + struct.pack(">HHb", receiver_major(source), minor, RECEIVER_BEACON_TX_POWER))
    return bytes([len(body) + 1, 0xFF]) + body


def receiver_beacon_pins(
    scanner_positions: dict[str, Any] | None,
    owner_pins: dict[str, Any] | None,
    room_of: Callable[[float, float, str], str] | None = None,
) -> dict[str, dict[str, Any]]:
    """{key: pin} for each placed receiver, in the form of model.beacon_positions_m().

    scanner_positions is model.scanner_positions_m(): {source: {x_m, y_m, z_m?, floor_id}}.
    owner_pins is model.beacon_positions_m(): a key already there keeps the owner's pin.
    room_of(x_m, y_m, floor_id) names the room at a point, or "" for none."""
    by_key: dict[str, list[tuple[str, dict[str, Any]]]] = {}
    for source, pos in (scanner_positions or {}).items():
        if not isinstance(pos, dict) or not isinstance(pos.get("x_m"), (int, float)) or not isinstance(pos.get("y_m"), (int, float)):
            continue
        key = receiver_beacon_key(source)
        if key is None:
            continue
        by_key.setdefault(key, []).append((str(source), pos))
    taken = owner_pins or {}
    out: dict[str, dict[str, Any]] = {}
    for key, found in by_key.items():
        if len(found) != 1 or key in taken:
            continue
        source, pos = found[0]
        floor_id = str(pos.get("floor_id") or "")
        room = ""
        if room_of is not None:
            try:
                room = room_of(float(pos["x_m"]), float(pos["y_m"]), floor_id) or ""
            except (ValueError, TypeError, KeyError, AttributeError):
                room = ""   # a room lookup that fails leaves the pin without a room
        pin: dict[str, Any] = {"x_m": float(pos["x_m"]), "y_m": float(pos["y_m"]), "floor_id": floor_id,
                               "room": room, "kind": "receiver_beacon", "label": f"Receiver {source}",
                               "receiver": source}
        if isinstance(pos.get("z_m"), (int, float)):
            pin["z_m"] = float(pos["z_m"])
        out[key] = pin
    return out
