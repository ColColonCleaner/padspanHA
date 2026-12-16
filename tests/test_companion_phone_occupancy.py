# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""A Companion App phone counts as its person in the occupancy estimate (T0389).

With hybrid counting off ("phones only"), the estimate counted IRK phones and
unclaimed phone signals only. A Companion App phone sends a fixed iBeacon and
no IRK, and its label made it a thing, so a house with its owner's phone placed
in the Office said nobody was home. ws_companion.transmitter_ids reads the
transmitter's id for discovery and for the count. _irk_phones counts each
Companion App key as a phone, named by the person who has its tracker, and a
watch on that person joins the same person.
"""

from __future__ import annotations

import pytest

from custom_components.padspan_ha import ws_occupancy as O
from custom_components.padspan_ha.ws_companion import transmitter_ids

UUID = "2e391658-3d42-4cdf-99b8-12845c50def8"
PHONE = f"ibeacon:{UUID}:100:40004"
WATCH = "ibeacon:19ff3cd8-5f92-47ea-8ba3-1e77d886e745:100:40004"
DANIEL = {"device_tracker.daniels_phone", "device_tracker.dernwatch25"}


def _obj(key, label, room="Office"):
    return {"key": key, "kind": "ibeacon", "user_label": label, "room": room}


def test_the_transmitter_id_forms() -> None:
    assert transmitter_ids({"id": f"{UUID}_100_40004"}) == (UUID, 100, 40004, f"{UUID}_100_40004")
    assert transmitter_ids({"transmitting_id": f"{UUID.upper()}-7-9"})[:3] == (UUID, 7, 9)
    assert transmitter_ids({"UUID": UUID.replace("-", ""), "Major": "1", "Minor": 2})[:3] == (UUID, 1, 2)
    assert transmitter_ids({}, f"{UUID}_3_4")[:3] == (UUID, 3, 4)
    assert transmitter_ids({}) is None and transmitter_ids(None, "Transmitting") is None
    with pytest.raises(ValueError):
        transmitter_ids({"uuid": UUID, "Major": "high"})


def test_phones_only_counts_the_phone_as_its_person() -> None:
    companions = {PHONE: (set(DANIEL), "Daniel Gradinjan"), WATCH: (set(DANIEL), "Daniel Gradinjan")}
    objects = [_obj(PHONE, "Daniels Phone"), _obj(WATCH, "DernWatch26")]
    people: list = []
    O._claim_objects(people, objects)
    O._irk_phones(objects, people, None, companions)
    assert [(p["name"], p["room"]) for p in people] == [("Daniel Gradinjan", "Office")]
    assert people[0]["via"] == "Daniels Phone (Companion app)"
    assert all(o["_claimed"] for o in objects)


def test_hybrid_places_the_known_person_once() -> None:
    companions = {PHONE: (set(DANIEL), "Daniel Gradinjan")}
    objects = [_obj(PHONE, "Phone of mine")]
    people = [{"name": "Daniel Gradinjan", "entity_id": "person.daniel_gradinjan", "trackers": set(DANIEL),
               "match_names": {"daniel gradinjan"}, "aliases": [], "room": None, "via": "person entity"}]
    O._claim_objects(people, objects)
    O._irk_phones(objects, people, None, companions)
    assert len(people) == 1 and people[0]["room"] == "Office"
    assert people[0]["via"] == "Phone of mine (Companion app)"


def test_a_labelled_ibeacon_that_is_no_phone_stays_a_thing() -> None:
    objects = [_obj("ibeacon:74278bda-b644-4520-8f0c-720eaf059935:1:2", "Car keys")]
    people: list = []
    O._irk_phones(objects, people, None, {PHONE: (set(DANIEL), "Daniel Gradinjan")})
    assert people == [] and not objects[0].get("_claimed")


def test_companion_phones_reads_each_transmitter_and_its_device_trackers(monkeypatch) -> None:
    from types import SimpleNamespace as NS

    from homeassistant.helpers import entity_registry as er

    from custom_components.padspan_ha import ws_companion

    def ent(eid, platform="mobile_app", device="dev_phone", disabled=None):
        return NS(entity_id=eid, platform=platform, device_id=device, disabled_by=disabled)
    entities = [ent("sensor.daniels_phone_ble_transmitter"), ent("device_tracker.daniels_phone"),
                ent("sensor.old_phone_ble_transmitter", device="dev_old", disabled="user"),
                ent("sensor.other_ble_transmitter", platform="template", device="dev_x")]
    monkeypatch.setattr(er, "async_get", lambda _h: NS(entities={e.entity_id: e for e in entities}))
    states = {"sensor.daniels_phone_ble_transmitter": NS(state="Transmitting", attributes={"id": f"{UUID}_100_40004"})}
    sensors = [NS(entity_id=e) for e in states]
    hass = NS(states=NS(get=states.get, async_all=lambda domain: sensors if domain == "sensor" else []))
    assert ws_companion.companion_phones(hass) == {PHONE: {"device_tracker.daniels_phone"}}
    # A house with no BLE transmitter state asks the registry nothing.
    monkeypatch.setattr(er, "async_get", lambda _h: pytest.fail("the registry was read"))
    assert ws_companion.companion_phones(NS(states=NS(get=states.get, async_all=lambda domain: []))) == {}


def test_the_estimate_reads_the_companion_phones(monkeypatch) -> None:
    """The whole estimate, phones only: an unlabelled Companion App phone in the Office is its person,
    and the same key with no Companion App behind it counts nobody."""
    from tests.test_occupancy_people import _estimate, _hass, _obj as _seen

    phone = _seen(PHONE, "ibeacon", room="Office")
    h = _hass(monkeypatch, objects={PHONE: phone}, settings={"occupancy_hybrid_enabled": False})
    monkeypatch.setattr(O, "_companion_owners", lambda _h: {PHONE: (set(DANIEL), "Daniel Gradinjan")})
    res = _estimate(h)
    assert [(p["name"], p["room"]) for p in res["people"]] == [("Daniel Gradinjan", "Office")]
    assert res["total_estimate"] == 1
    monkeypatch.setattr(O, "_companion_owners", lambda _h: {})
    assert _estimate(h)["total_estimate"] == 0
