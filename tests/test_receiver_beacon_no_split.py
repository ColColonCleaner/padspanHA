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


def test_the_snapshot_marks_each_receiver_beacon_as_a_single_sender() -> None:
    src = _BUILDER.read_text(encoding="utf-8")
    assert "from .receiver_beacons import RECEIVER_BEACON_UUID" in src
    assert "single_sender=str(g.get(\"uuid\") or \"\").lower() == RECEIVER_BEACON_UUID" in src
