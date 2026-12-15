# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""A receiver's own beacon judges no receiver (presence_coordinator.is_receiver_beacon, T0389).

A receiver never hears its own advertisement: in one house, no kiosk was among the hearers of its own beacon.
So the receiver that hears such a beacon loudest always sits in another room, and each poll that judged it
counted as a disagreement. Health then said that three correctly placed kiosks often point to the wrong room,
the one that heard three other kiosks' beacons loudest at 3% agreement. Health names each receiver by its
display name, the name it goes by everywhere in the panel, not by the scanner's own name with its address.
"""

from __future__ import annotations

import random

from custom_components.padspan_ha import presence_coordinator as pc
from custom_components.padspan_ha.receiver_beacons import receiver_beacon_key
from tests.test_honest_accuracy import S2A, S2F, ROOMS, make_coord, rssi_at

KITCHEN_KIOSK_BEACON = receiver_beacon_key("94:08:53:2A:F6:40")


def test_the_receiver_beacon_keys_are_known_whatever_their_major() -> None:
    assert pc.is_receiver_beacon(KITCHEN_KIOSK_BEACON)
    assert pc.is_receiver_beacon("ibeacon:fde3b150-2f64-43ba-aee9-867f75ee4a6f:1:63040")      # the first major
    assert pc.is_receiver_beacon("ibeacon:FDE3B150-2F64-43BA-AEE9-867F75EE4A6F:298:63040")
    assert not pc.is_receiver_beacon("ibeacon:74278bda-b644-4520-8f0c-720eaf059935:1:2")
    assert not pc.is_receiver_beacon("ble:94:08:53:2A:F6:40")
    assert not pc.is_receiver_beacon(None)


def _walk(key: str):
    """The receiver k1 beside the object is set to the Office: it hears the object best, and the object is in
    the Kitchen."""
    coord = make_coord()
    wrong_area = {**S2A, "k1": "Office"}
    rng = random.Random(5)
    for _ in range(40):
        coord._smooth_room(key, "AA:00:00:00:00:01", {"AA:00:00:00:00:01": rssi_at(1.2, 1.2, rng, sd=1.0)},
                           wrong_area, 3, 2, S2F, ROOMS)
    return coord


def test_a_receiver_beacon_marks_no_receiver_down() -> None:
    coord = _walk(KITCHEN_KIOSK_BEACON)
    assert coord._confirmed_room[KITCHEN_KIOSK_BEACON] == "Kitchen"
    assert coord._scanner_agree == {} and coord._scanner_reliability == {}


def test_any_other_object_still_marks_the_receiver_down() -> None:
    coord = _walk("01")
    assert coord._scanner_reliability["k1"] < 0.8


def test_health_names_a_receiver_by_its_display_name() -> None:
    src = open("custom_components/padspan_ha/ws_diagnostics.py", encoding="utf-8").read()
    assert ('_nm = _r.get("display_name") or _r.get("name") or _r.get("area_name") or _r.get("area") or ""'
            in src)
