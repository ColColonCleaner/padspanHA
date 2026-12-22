"""Every receiver's advertisements reach the median over the last poll.

Home Assistant's general callback (`async_register_callback`) gives a tag's advertisement to the one
scanner that owns the address, and skips a repeat of the same data. So `_rssi_samples` held the owner's
samples only, the median needed 3 of them, and every other receiver's reading was one cached value
from the 5-second reseed. A per-address subscription (`async_register_advertisement_callback`) fires
for every advertisement of every scanner. BluetoothLive follows each cached address with one, and
`_on_adv_sample` adds each advertisement as a sample, with no cache record.
"""

from __future__ import annotations

import asyncio
import sys
import time
import types
from types import SimpleNamespace

from tests.test_maker_address_rules import PROXY, _advert, _bluez, _esphome, _stack

TAG = "D0:AD:5A:5A:5A:12"
OTHER_TAG = "D0:AD:5A:5A:5A:13"


def _home_assistant(monkeypatch, fail_for=()):
    """A stand-in for homeassistant.components.bluetooth that records the per-address subscriptions.

    Returns (subs, cancelled): the callback of each address, and the addresses whose subscription was cancelled.
    """
    subs: dict = {}
    cancelled: list = []

    def register(hass, callback, address):
        if address in fail_for:
            raise RuntimeError("the manager refused")
        assert address not in subs, "one subscription for each address"
        subs[address] = callback
        return lambda: cancelled.append(address)

    bt = types.ModuleType("homeassistant.components.bluetooth")
    bt.async_register_advertisement_callback = register
    bt.async_current_scanners = lambda hass: []
    monkeypatch.setitem(sys.modules, "homeassistant.components.bluetooth", bt)
    import homeassistant.components as hc

    monkeypatch.setattr(hc, "bluetooth", bt, raising=False)
    return subs, cancelled


def _following(monkeypatch, **kwargs):
    """A BluetoothLive with the per-address subscription on, and the recorder."""
    _BL, bl = _stack(monkeypatch)
    subs, cancelled = _home_assistant(monkeypatch, **kwargs)
    bl._adv_per_address = True
    return bl, subs, cancelled


def _heard(address: str, source: str, rssi, age_s: float = 0.0):
    """What Home Assistant hands a per-address callback: one advertisement of one scanner."""
    return SimpleNamespace(address=address, source=source, rssi=rssi, time=time.monotonic() - age_s if age_s else 0)


def _sample_count(bl, address: str, source: str) -> int:
    return len(bl._rssi_samples.get(address, {}).get(source, ()))


def test_a_new_address_gets_one_subscription(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    assert list(subs) == [TAG]
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    assert list(subs) == [TAG] and list(bl._adv_unsubs) == [TAG]


def test_with_the_subscription_off_nothing_is_subscribed_and_on_adv_keeps_its_samples(monkeypatch) -> None:
    _BL, bl = _stack(monkeypatch)
    subs, _ = _home_assistant(monkeypatch)
    assert bl._adv_per_address is False
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    assert subs == {} and _sample_count(bl, TAG, PROXY) == 2


def test_each_scanners_advertisement_is_a_sample(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    bl._on_adv(_advert(TAG, _bluez(TAG)))                                       # hci0 hears it too
    for rssi in (-70, -71, -72, -73):
        subs[TAG](_heard(TAG, PROXY, rssi))
    for rssi in (-60, -61):
        subs[TAG](_heard(TAG, "hci0", rssi))
    subs[TAG](_heard(TAG, "AA:BB:CC:00:00:09", -80))                            # a scanner with no cache record
    assert _sample_count(bl, TAG, PROXY) == 4
    assert _sample_count(bl, TAG, "hci0") == 2
    assert _sample_count(bl, TAG, "AA:BB:CC:00:00:09") == 1


def test_a_sample_adds_no_cache_record_and_no_last_heard_time(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    heard_before = dict(bl._radio_last_heard)
    subs[TAG](_heard(TAG, "AA:BB:CC:00:00:09", -80))
    assert set(bl._seen_by_source[TAG]) == {PROXY}
    assert bl._radio_last_heard == heard_before


def test_on_adv_adds_no_second_sample_for_a_followed_address(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    for _ in range(3):
        bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    assert _sample_count(bl, TAG, PROXY) == 0, "the per-address callback gives the samples of a followed address"
    subs[TAG](_heard(TAG, PROXY, -70))
    assert _sample_count(bl, TAG, PROXY) == 1


def test_samples_that_say_nothing_are_left_out(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    for rssi in (None, 0, -127, -128, "x"):
        subs[TAG](_heard(TAG, PROXY, rssi))
    subs[TAG](SimpleNamespace(address=TAG, source="", rssi=-70, time=0))        # no scanner named
    subs[TAG](_heard(TAG, PROXY, -70, age_s=30.0))                              # a replay of old history
    assert _sample_count(bl, TAG, PROXY) == 0
    subs[TAG](_heard(TAG, PROXY, -70, age_s=1.0))
    assert _sample_count(bl, TAG, PROXY) == 1


def test_an_address_that_left_the_cache_gets_no_sample(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    del bl._seen_by_source[TAG]
    subs[TAG](_heard(TAG, PROXY, -70))
    assert TAG not in bl._rssi_samples


def test_the_callback_never_raises_into_home_assistant(monkeypatch) -> None:
    bl, _subs, _ = _following(monkeypatch)
    bl._on_adv_sample(object())
    bl._on_adv_sample(None)
    bl._on_adv_sample(SimpleNamespace(address=TAG, source=PROXY, rssi=-70, time="x"))


def test_a_sample_list_keeps_the_newest_32(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    for i in range(50):
        subs[TAG](_heard(TAG, PROXY, -50 - i))
    assert _sample_count(bl, TAG, PROXY) == 32
    assert [r for _t, r in bl._rssi_samples[TAG][PROXY]][-1] == -99.0


def test_the_snapshot_follows_each_cached_address_and_drops_the_pruned_ones(monkeypatch) -> None:
    bl, subs, cancelled = _following(monkeypatch)
    bl._seen_by_source[TAG] = {}                                                # as the reseed fills it
    bl._seen_by_source[OTHER_TAG] = {}
    bl._sync_tracking()
    assert set(subs) == {TAG, OTHER_TAG} and set(bl._adv_unsubs) == {TAG, OTHER_TAG}
    bl._sync_tracking()
    assert set(subs) == {TAG, OTHER_TAG}, "no second subscription for an address that has one"
    del bl._seen_by_source[OTHER_TAG]
    bl._sync_tracking()
    assert cancelled == [OTHER_TAG] and set(bl._adv_unsubs) == {TAG}


def test_get_snapshot_follows_the_cache(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    bl._seen_by_source[OTHER_TAG] = bl._seen_by_source[TAG]                     # a second address from the reseed
    bl.get_snapshot()
    assert set(subs) == {TAG, OTHER_TAG}


def test_unload_cancels_every_subscription_and_turns_the_switch_off(monkeypatch) -> None:
    bl, _subs, cancelled = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    bl._on_adv(_advert(OTHER_TAG, _esphome(OTHER_TAG, 1), source=PROXY))
    bl.unload()
    assert sorted(cancelled) == sorted([TAG, OTHER_TAG]) and bl._adv_unsubs == {}
    assert bl._adv_per_address is False
    bl._seen_by_source[TAG] = {}
    bl._sync_tracking()
    assert bl._adv_unsubs == {}, "an unloaded instance subscribes to nothing"


def test_a_refused_subscription_leaves_the_address_to_the_general_callback(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch, fail_for=(TAG,))
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    assert TAG not in subs and TAG not in bl._adv_unsubs
    assert _sample_count(bl, TAG, PROXY) == 2, "on_adv keeps adding its samples while no subscription holds"


def test_the_median_takes_a_second_receivers_samples(monkeypatch) -> None:
    """The cause: a receiver that did not own the tag had one cached value, and no median."""
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))                    # reading -60 for each receiver
    bl._on_adv(_advert(TAG, _bluez(TAG)))
    for rssi in (-70, -71, -90, -72, -71):                                       # five advertisements at the proxy
        subs[TAG](_heard(TAG, PROXY, rssi))
    subs[TAG](_heard(TAG, "hci0", -62))                                         # one at hci0: below the 3 the median needs
    readings = {a["source"]: a["rssi"] for a in bl.get_snapshot()["advertisements"] if a["address"] == TAG}
    assert readings[PROXY] == -71, "the median of the five, a deep fade left out"
    assert readings["hci0"] == -60, "under 3 samples keeps the cached reading"


def test_a_followed_address_reaches_the_same_median_from_one_scanner(monkeypatch) -> None:
    """Moving the owner's samples from _on_adv to the per-address callback changes nothing for it."""
    bl, subs, _ = _following(monkeypatch)
    bl._on_adv(_advert(TAG, _esphome(TAG, 1), source=PROXY))
    for rssi in (-80, -60, -70):
        subs[TAG](_heard(TAG, PROXY, rssi))
    reading = [a["rssi"] for a in bl.get_snapshot()["advertisements"] if a["address"] == TAG]
    assert reading == [-70]


def test_the_subscription_runs_on_the_event_loop_when_the_snapshot_runs_elsewhere(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    queued: list = []
    # A recording stand-in: a real new event loop waits in accept() on Windows (the note's run 175).
    loop = SimpleNamespace(call_soon_threadsafe=lambda func, *args: queued.append((func, args)))
    bl.hass = SimpleNamespace(loop=loop, data={})
    bl._seen_by_source[TAG] = {}
    bl._sync_tracking()                                                         # no loop is running in this thread
    assert subs == {} and len(queued) == 1, "the subscription waits for the loop"
    for func, args in queued:
        func(*args)
    assert list(subs) == [TAG]
    queued.clear()
    del bl._seen_by_source[TAG]
    bl._sync_tracking()
    assert len(queued) == 1
    for func, args in queued:
        func(*args)
    assert bl._adv_unsubs == {}


def test_on_the_event_loop_the_subscription_is_made_at_once(monkeypatch) -> None:
    bl, subs, _ = _following(monkeypatch)
    queued: list = []
    loop = SimpleNamespace(call_soon_threadsafe=lambda func, *args: queued.append((func, args)))
    bl.hass = SimpleNamespace(loop=loop, data={})
    monkeypatch.setattr(asyncio, "get_running_loop", lambda: loop)              # this thread runs the loop
    bl._seen_by_source[TAG] = {}
    bl._track(TAG)
    assert list(subs) == [TAG] and queued == []
