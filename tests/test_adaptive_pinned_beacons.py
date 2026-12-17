# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Adaptive learning takes a pinned beacon's room as certain (presence_coordinator._smooth_room, T0389).

Settings → Adaptive Learning: "PadSpan passively learns room RSSI fingerprints from high-confidence room
assignments." A pinned beacon, an owner's pin or a receiver's own beacon at its receiver (receiver_beacons.py), is
in its pin's room by declaration. So its readings go into that room's fingerprint whatever the vote's confidence,
whether or not it is labelled, and whatever the room's motion sensors say. A solved room keeps every gate.

Run through the real smoother: 40 polls, 10 s apart, of a beacon that the Kitchen's receivers hear best.
"""

from __future__ import annotations

import random
from unittest.mock import MagicMock, patch

from custom_components.padspan_ha.adaptive_store import AdaptiveStore, _empty_data
from custom_components.padspan_ha.const import DATA_ADAPTIVE, DOMAIN
from custom_components.padspan_ha.receiver_beacons import receiver_beacon_key
from tests.test_honest_accuracy import ROOMS, S2A, S2F, make_coord, rssi_at

BEACON = "ibeacon:74278bda-b644-4520-8f0c-720eaf059935:1:2"
KIOSK_BEACON = receiver_beacon_key("94:08:53:2A:F6:40")
ADDR = "AA:00:00:00:00:01"


def _run(key: str, *, pin_room: str | None = None, label: str | None = None, motion: bool | None = False,
         adaptive: bool = True):
    """The learned rooms, one per observation. motion: what the room's motion sensors say (None: the room
    has none)."""
    coord = make_coord({"adaptive_learning_enabled": adaptive})
    store = AdaptiveStore.__new__(AdaptiveStore)       # as tests/test_adaptive_store.py builds it: no disk
    store.hass, store.store, store.data = coord.hass, MagicMock(), _empty_data()
    store.observe = MagicMock(wraps=store.observe)
    coord.hass.data[DOMAIN][DATA_ADAPTIVE] = store
    if pin_room:
        coord._pin_rooms[key] = pin_room          # what _async_poll builds from the pins each poll
        coord._confirmed_room[key] = pin_room     # and the pin override then holds
    if label:
        coord._known_objs[key] = {"user_label": label}
    rng = random.Random(7)
    with patch.object(coord, "_room_corroborated", lambda _room: motion):
        for t in range(40):
            coord._smooth_room(key, ADDR, {ADDR: rssi_at(1.2, 1.2, rng, sd=2.0)}, S2A, 3, 2, S2F, ROOMS,
                               1000.0 + 10.0 * t)
    return [c.args[0] for c in store.observe.call_args_list], store


def test_a_pinned_beacon_records_its_pin_room_with_no_label_and_no_motion() -> None:
    rooms, store = _run(BEACON, pin_room="Hall")
    # 390 s of polls at one observation per 300 s at most: the first, then one more.
    assert rooms == ["Hall", "Hall"]
    assert store.observe.call_args.args[1] == "main"
    # The Hall's fingerprint holds the five receivers' readings; no other room has one.
    assert set(store.data["room_fingerprints"]) == {"Hall"} and len(store.data["room_fingerprints"]["Hall"]) == 5


def test_a_receiver_beacon_records_its_receiver_room() -> None:
    rooms, _ = _run(KIOSK_BEACON, pin_room="Kitchen")
    assert rooms == ["Kitchen", "Kitchen"]


def test_an_unpinned_unlabelled_beacon_records_nothing() -> None:
    rooms, _ = _run(BEACON)
    assert rooms == []


def test_a_solved_room_still_needs_the_motion_check() -> None:
    """A labelled beacon, solved to the Kitchen: no record while the Kitchen's motion sensors say nobody is
    there, and records once they agree or the room has none. It records later than a pin does: only once its
    vote's confidence reaches 0.7, so once in these 390 s, against twice for a pin."""
    assert _run(BEACON, label="Keys", motion=False)[0] == []
    assert _run(BEACON, label="Keys", motion=True)[0] == ["Kitchen"]
    assert _run(BEACON, label="Keys", motion=None)[0] == ["Kitchen"]


def test_nothing_records_with_adaptive_learning_off() -> None:
    assert _run(BEACON, pin_room="Hall", adaptive=False)[0] == []
