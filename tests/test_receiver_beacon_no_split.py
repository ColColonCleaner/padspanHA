"""A receiver beacon is one device, whatever addresses it sends from.

A receiver beacon's key carries its receiver's own Bluetooth address in its
major and minor (receiver_beacons.py), so no two senders share one key. A
kiosk sends it as non-connectable advertising, and the kernel gives each such
advertising set a new non-resolvable random address. When two of those
addresses each re-advertised inside one poll window, the persistence test read
them as a pack and split LKiosk1's beacon into one unidentified object per
address: about 50 in one hour, which filled Traceback's New Objects list
(T0389).
"""
from __future__ import annotations

import pathlib

from custom_components.padspan_ha.beacon_identity import decide_split

_BUILDER = pathlib.Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "snapshot_builder.py"

# Two non-resolvable random addresses that both persisted: what made the split.
_TWO_KEPT = ["3F:A4:C0:E9:D9:CC", "33:14:C3:00:E4:59"]


def test_two_persisted_addresses_split_an_ordinary_beacon() -> None:
    d = decide_split(_TWO_KEPT, set(_TWO_KEPT), all_rpa=False, default_uuid=False, same_oui=False)
    assert d.split is True, d.reason


def test_a_single_sender_never_splits() -> None:
    d = decide_split(_TWO_KEPT, set(_TWO_KEPT), all_rpa=False, default_uuid=False, same_oui=False,
                     single_sender=True)
    assert d.split is False, d.reason
    assert "receiver beacon" in d.reason


def test_a_single_sender_never_splits_on_first_sighting() -> None:
    d = decide_split(_TWO_KEPT, None, all_rpa=False, default_uuid=False, same_oui=False, single_sender=True)
    assert d.split is False, d.reason


def test_a_receiver_beacon_is_named_after_the_receiver_that_sends_it() -> None:
    # The Master Bathroom kiosk (00:F4:8D:62:12:1A) sends major 0x0100 + 0x62 = 354 and minor 0x121A = 4634. Its
    # beacon is named after it, never "iBeacon fde3b150" (T0389).
    from custom_components.padspan_ha.snapshot_builder import _receiver_beacon_names
    snap = {"ble": {"radios": [{"source": "00:F4:8D:62:12:1A", "display_name": "LKiosk - Master Bathroom"},
                               {"source": "not-an-address", "display_name": "ESPHome proxy"}]}}
    names = _receiver_beacon_names(snap)
    assert names == {"ibeacon:fde3b150-2f64-43ba-aee9-867f75ee4a6f:354:4634":
                     {"source": "00:F4:8D:62:12:1A", "name": "LKiosk - Master Bathroom"}}
    # The name and receiver_beacon_of on the object: test_the_snapshot_names_a_receiver_beacon_after_its_receiver runs
    # them through the real build (T0389).


def test_the_live_snapshot_sets_each_receiver_beacon_aside() -> None:
    # A receiver's own beacon is no device a user can move, rename or label: the copy that live_snapshot sends keeps
    # it on objects.receiver_beacons, off objects.list and off the summary's counts. An old per-address key goes too.
    from custom_components.padspan_ha.snapshot_builder import set_aside_receiver_beacons
    rb = {"key": "ibeacon:fde3b150-2f64-43ba-aee9-867f75ee4a6f:354:4634", "identified": True,
          "receiver_beacon_of": {"source": "00:F4:8D:62:12:1A", "name": "LKiosk - Master Bathroom"}}
    old = {"key": "ibeacon:fde3b150-2f64-43ba-aee9-867f75ee4a6f:298:65286:2C:0E:78:48:B8:E7", "identified": False}
    tag = {"key": "ibeacon:426c7565-4368-6172-6d42-6561636f6e73:3838:4949", "identified": False}
    summary = {"total": 3, "unidentified": 2}
    snap = {"objects": {"list": [rb, tag, old], "summary": summary}}
    assert set_aside_receiver_beacons(snap) == 2
    assert snap["objects"]["list"] == [tag] and snap["objects"]["receiver_beacons"] == [rb, old]
    assert snap["objects"]["summary"] == {"total": 1, "unidentified": 1}
    assert summary == {"total": 3, "unidentified": 2}, "the cached summary is not changed in place"
    src = _BUILDER.read_text(encoding="utf-8")
    assert src.index("set_aside_receiver_beacons(snap)") < src.index('connection.send_result(msg["id"], {"snapshot": snap})')


def _ibeacon_keys(monkeypatch, uuid_hex: str, polls: int = 4) -> list[str]:
    """The ibeacon object keys of a real _build_live_snapshot (_ibeacon_objects)."""
    return sorted(_ibeacon_objects(monkeypatch, uuid_hex, polls))


def _ibeacon_objects(monkeypatch, uuid_hex: str, polls: int = 4) -> dict[str, dict]:
    """The ibeacon objects, by key, of a real _build_live_snapshot after `polls` builds of one beacon (major 354,
    minor 4634) heard from the two persisted addresses, in tests/test_merge_guard.py's stand-in house, with the
    Master Bathroom kiosk (00:F4:8D:62:12:1A) as one of its receivers."""
    import asyncio
    from types import SimpleNamespace

    from custom_components.padspan_ha import snapshot_builder as SB
    from custom_components.padspan_ha.private_ble_resolver import PrivateBLEResolver
    from tests.test_merge_guard import _ad, _hass

    payload = bytes.fromhex("0215" + uuid_hex + "0162" + "121a" + "c5")   # major 354, minor 4634, tx -59
    ads = [_ad(a, name="", manuf={76: payload}) for a in _TWO_KEPT]
    hass = _hass()
    bl = SimpleNamespace(get_snapshot=lambda max_ads=5000, max_age_s=14400: {
        "radios": [{"source": "s1", "name": "s1"},
                   {"source": "00:F4:8D:62:12:1A", "name": "LKiosk - Master Bathroom"}],
        "advertisements": [dict(a) for a in ads], "diag": {"ok": True, "errors": []}})
    resolver = PrivateBLEResolver(hass)

    async def _res(_h):
        return resolver
    monkeypatch.setattr(SB, "get_bluetooth_live", lambda _h: bl)
    monkeypatch.setattr(SB, "_get_ble_resolver", _res)
    snap = None
    for _ in range(polls):
        snap = asyncio.run(SB._build_live_snapshot(hass))
    return {o["key"]: o for o in snap["objects"]["list"] if str(o.get("key", "")).startswith("ibeacon:")}


def test_the_snapshot_marks_each_receiver_beacon_as_a_single_sender(monkeypatch) -> None:
    """RUN through the real _build_live_snapshot (T0389): the receiver beacon heard from two persisted random
    addresses stays one object; an ordinary beacon heard the same way splits into one for each address. A mutant
    that never marks the receiver beacon as a single sender splits it, and fails this."""
    from custom_components.padspan_ha.receiver_beacons import RECEIVER_BEACON_UUID
    ours = _ibeacon_keys(monkeypatch, RECEIVER_BEACON_UUID.replace("-", ""))
    assert ours == [f"ibeacon:{RECEIVER_BEACON_UUID}:354:4634"], ours
    other = _ibeacon_keys(monkeypatch, "426c75654368617" + "26d42656163" + "6f6e73")   # 426c7565-4368-6172-6d42-6561636f6e73
    base = "ibeacon:426c7565-4368-6172-6d42-6561636f6e73:354:4634"
    assert {f"{base}:{a}" for a in _TWO_KEPT} <= set(other), other


def test_the_snapshot_names_a_receiver_beacon_after_its_receiver(monkeypatch) -> None:
    """RUN through the real _build_live_snapshot (T0389): the Master Bathroom kiosk's beacon is named after it and
    carries receiver_beacon_of; an ordinary beacon with the same major and minor is neither."""
    from custom_components.padspan_ha.receiver_beacons import RECEIVER_BEACON_UUID
    ours = _ibeacon_objects(monkeypatch, RECEIVER_BEACON_UUID.replace("-", ""))[f"ibeacon:{RECEIVER_BEACON_UUID}:354:4634"]
    assert ours.get("name") == "LKiosk - Master Bathroom's own beacon", ours.get("name")
    assert ours.get("receiver_beacon_of") == {"source": "00:F4:8D:62:12:1A", "name": "LKiosk - Master Bathroom"}, ours
    other = _ibeacon_objects(monkeypatch, "426c7565436861726d426561636f6e73")
    assert all("receiver_beacon_of" not in o and "own beacon" not in str(o.get("name")) for o in other.values()), other
