# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The recorder of a walking calibration (T0389): each live advertisement of a followed address reaches the walk's session.

BluetoothLive._on_adv_sample sees every advertisement of every scanner for a followed address. A walk keeps each one with its
own time, so the session gets the raw stream and never the median over a poll.
"""

from __future__ import annotations

import time

from custom_components.padspan_ha.walk_session import WalkSession
from tests.test_ble_per_address_samples import PROXY, TAG, _advert, _esphome, _following, _heard

OTHER = "D0:AD:5A:5A:5A:13"


def _followed(monkeypatch):
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    return bl, subs


def test_a_sink_gets_each_advertisement_with_its_scanner_and_time(monkeypatch) -> None:
    bl, subs = _followed(monkeypatch)
    got: list = []
    bl.add_walk_sink(lambda a, t, s, r: got.append((a, t, s, r)))
    before = time.time()
    subs[TAG](_heard(TAG, PROXY, -70))
    subs[TAG](_heard(TAG, "hci0", -61))
    assert [(a, s, r) for a, _t, s, r in got] == [(TAG, PROXY, -70.0), (TAG, "hci0", -61.0)]
    assert all(before - 1 <= t <= time.time() + 1 for _a, t, _s, _r in got)


def test_a_replayed_advertisement_and_a_dead_rssi_reach_no_sink(monkeypatch) -> None:
    bl, subs = _followed(monkeypatch)
    got: list = []
    bl.add_walk_sink(lambda *a: got.append(a))
    subs[TAG](_heard(TAG, PROXY, -70, age_s=30.0))
    subs[TAG](_heard(TAG, PROXY, 0))
    subs[TAG](_heard(TAG, PROXY, -127))
    assert got == []


def test_stopping_a_sink_ends_its_stream_and_stopping_twice_is_harmless(monkeypatch) -> None:
    bl, subs = _followed(monkeypatch)
    got: list = []
    stop = bl.add_walk_sink(lambda *a: got.append(a))
    subs[TAG](_heard(TAG, PROXY, -70))
    stop()
    stop()
    subs[TAG](_heard(TAG, PROXY, -71))
    assert len(got) == 1 and bl._walk_sinks == []


def test_a_sink_that_raises_stops_neither_the_samples_nor_the_other_sinks(monkeypatch) -> None:
    bl, subs = _followed(monkeypatch)
    got: list = []

    def broken(*_a):
        raise RuntimeError("a recorder's fault")

    bl.add_walk_sink(broken)
    bl.add_walk_sink(lambda *a: got.append(a))
    subs[TAG](_heard(TAG, PROXY, -70))
    assert len(got) == 1
    assert len(bl._rssi_samples[TAG][PROXY]) >= 1


def test_the_session_keeps_the_readings_of_its_own_address_only(monkeypatch) -> None:
    bl, subs = _followed(monkeypatch)
    bl._on_adv(_advert(OTHER, _esphome(OTHER, 1), source=PROXY))
    session = WalkSession("w1", frozenset({TAG}))
    bl.add_walk_sink(session.add_address_reading)
    subs[TAG](_heard(TAG, PROXY, -70))
    subs[TAG](_heard(TAG, "hci0", -62))
    subs[OTHER](_heard(OTHER, PROXY, -50))
    assert [(s, r) for _t, s, r in session.readings] == [(PROXY, -70.0), ("hci0", -62.0)]


def test_without_a_sink_the_samples_are_as_they_were(monkeypatch) -> None:
    bl, subs = _followed(monkeypatch)
    subs[TAG](_heard(TAG, PROXY, -70))
    assert bl._walk_sinks == [] and len(bl._rssi_samples[TAG][PROXY]) >= 1
