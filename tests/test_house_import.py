# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""padspan_ha.house_import (house_import.py, Projects T0389 A205).

A house drawn in a CAD program gives exact numbers for each map's placement and each room's outline. The action
takes one plan file under the config folder and writes those numbers through PadSpan's own store methods, in a fixed
order: the calibration points erased, the placed things moved into the plan's frame, the kept maps placed again, the
new maps added and placed, the floor heights, then each listed floor's rooms. A dry run, the default, writes nothing."""

from __future__ import annotations

import asyncio
import json
import re
import struct
import zlib
from pathlib import Path
from types import SimpleNamespace

import pytest
import voluptuous as vol
import yaml

from custom_components.padspan_ha import house_import as HI
from custom_components.padspan_ha.const import DATA_CALIBRATION, DATA_FABRIC, DATA_MAPS, DATA_MODEL, DOMAIN

ROOT = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha"
PLACE = {"origin_x_m": 0.0, "origin_y_m": 0.0, "scale_x_m": 8.59, "scale_y_m": 12.19, "rotation_rad": 0.0,
         "shear_rad": 0.0}


def _run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


def _png(w: int, h: int) -> bytes:
    def chunk(kind: bytes, body: bytes) -> bytes:
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\xff\xff\xff" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def _plan(**over) -> dict:
    plan = {"erase_calibration": True,
            "move": {"upstairs": [0.99741, 0.0, 0.0, 0.0, 0.99699, 0.0]},
            "maps": [{"map_id": "m_up", "floor_id": "upstairs", "placement": PLACE},
                     {"floor_id": "outside", "name": "Site", "image": "padspan_ha/import/site.png",
                      "placement": dict(PLACE, origin_x_m=-5.0, scale_x_m=25.9, scale_y_m=73.5)}],
            "floors": [{"id": "downstairs", "base_elevation_m": 0.0}, {"id": "upstairs", "base_elevation_m": 2.63},
                       {"id": "outside", "base_elevation_m": 2.2744}],
            "rooms": {"upstairs": {"Kitchen": [[4, 0], [8.5, 0], [8.5, 4.4], [4, 4.4]]},
                      "outside": {"Garage": [[6.5, 15.3], [16.1, 15.3], [16.1, 23.2], [6.5, 23.2]]}}}
    plan.update(over)
    return plan


class _Store:
    def __init__(self, log, name):
        self.log, self.name = log, name

    async def async_save(self, data):
        self.log.append((f"{self.name}.save", json.loads(json.dumps(data))))


class _Cal:
    def __init__(self, log):
        self.log = log
        self.store = _Store(log, "cal")
        self.data = {"points": [{"id": "p1"}, {"id": "p2"}]}

    def rf_points_changed(self):
        self.log.append(("cal.rf_points_changed",))

    async def async_clear_all(self):
        self.log.append(("cal.clear_all",))
        self.data = {"points": []}
        return 2

    async def async_remap_from_metres(self, map_id):
        self.log.append(("cal.remap", map_id))
        return 0


class _Fab:
    def __init__(self, log):
        self.log = log
        self.store = _Store(log, "fab")
        self.data = {
            "floors": {"upstairs": {"rooms": {"Kitchen": {}, "Living Room": {}}}},
            "scanner_positions_m": {"rx1": {"x_m": 2.0, "y_m": 4.0, "z_m": 1.2, "floor_id": "upstairs", "map_id": None},
                                    "rx2": {"x_m": 2.0, "y_m": 4.0, "z_m": 1.2, "floor_id": "downstairs"}},
            "beacon_positions_m": {"b1": {"x_m": 1.0, "y_m": 1.0, "floor_id": "upstairs", "room": "Kitchen"}},
            "light_positions_m": {"light.a": {"x_m": 3.0, "y_m": 3.0, "floor_id": "upstairs", "shape": "bulb"}},
            "rf_barriers_m": [{"id": "w1", "floor_id": "upstairs", "points_m": [[1.0, 1.0], [2.0, 1.0]]}],
        }

    async def async_correct_room(self, floor_id, room, geometry, source_map_id=None, source_transform=None,
                                 source_image=None):
        self.log.append(("fab.correct_room", floor_id, room, geometry["points_m"]))
        self.stamps = getattr(self, "stamps", {})
        self.stamps[room] = (source_map_id, source_transform, source_image)
        return {"ok": True}

    def _find_room_floor(self, room):
        return next((fl for fl, f in self.data["floors"].items() if room in (f.get("rooms") or {})), None)

    async def async_remove_room(self, room):
        fl = self._find_room_floor(room)
        self.log.append(("fab.remove_room", room))
        if fl:
            self.data["floors"][fl]["rooms"].pop(room)
        return {"ok": True, "room": room, "floor_id": fl, "removed": fl is not None}


class _Model:
    def __init__(self, log):
        self.log = log
        self.store = _Store(log, "mdl")
        self.data = {"room_meta": {}, "scanners": {}}
        self.transforms = {"m_up": dict(PLACE), "m_down": dict(PLACE)}
        self.drop_on_recompute: set = set()

    def map_transform(self, map_id):
        return self.transforms.get(map_id)

    def metres_to_map_frac(self, x, y, map_id):
        t = self.transforms.get(map_id)
        return None if not t else ((x - t["origin_x_m"]) / t["scale_x_m"], (y - t["origin_y_m"]) / t["scale_y_m"])

    def map_frac_to_metres(self, fx, fy, map_id):
        t = self.transforms[map_id]
        return (t["origin_x_m"] + fx * t["scale_x_m"], t["origin_y_m"] + fy * t["scale_y_m"])

    async def async_recompute_transform_for_map(self, map_id, map_dict, maps_store):
        self.log.append(("mdl.recompute", map_id))
        if map_id in self.drop_on_recompute:          # a picture of another shape: the placement goes
            self.transforms.pop(map_id, None)
        return True

    async def async_reanchor_map(self, map_id, map_dict, cal, **place):
        self.log.append(("mdl.reanchor", map_id, place))
        return {"ok": True}

    async def async_set_floor_elevations(self, entries):
        self.log.append(("mdl.floors", entries))
        return entries

    async def async_remove_room(self, room):
        self.log.append(("mdl.remove_room", room))
        return {"ok": True}

    async def async_rederive_map_fracs(self, map_id, map_dict):
        self.log.append(("mdl.rederive", map_id))
        return 0

    # The placed devices, as model_store keeps them in the fabric (light_positions_m), and the panel's setter.
    lights = {"light.a": {"x_m": 3.0, "y_m": 3.0, "floor_id": "upstairs", "shape": "bulb", "color": "#fbbf24",
                          "rotation": 15.0, "width_cm": 40.0, "label": "A", "z_m": 2.1}}

    def light_positions_m(self):
        return {k: dict(v) for k, v in self.lights.items()}

    async def async_set_light_position_m(self, entity_id, x_m, y_m, floor_id, color="", shape="", rotation=0.0,
                                         width_cm=None, height_cm=None, margin_cm=None, label="", z_m="keep"):
        self.log.append(("mdl.light", entity_id, x_m, y_m, floor_id))
        looks = {"color": color, "shape": shape, "rotation": rotation, "width_cm": width_cm, "height_cm": height_cm,
                 "margin_cm": margin_cm, "label": label}
        self.lights = dict(self.lights)
        self.lights[entity_id] = {"x_m": x_m, "y_m": y_m, "floor_id": floor_id, **looks, "z_kept": z_m == "keep"}

    async def async_remove_light_position_m(self, entity_id):
        self.log.append(("mdl.light_remove", entity_id))
        self.lights = {k: v for k, v in self.lights.items() if k != entity_id}


class _Maps:
    def __init__(self, log):
        self.log = log
        self.store = _Store(log, "maps")
        self.data = {"maps": [{"id": "m_up", "floor_id": "upstairs", "image": {"sha256": "aa", "width": 30, "height": 40},
                               "room_bounds": {"Old": {"type": "poly", "points": [[0, 0], [1, 0], [1, 1]]}}},
                              {"id": "m_down", "floor_id": "downstairs"}]}

    async def async_update_map(self, map_id, room_bounds=None, stack=None, name=None):
        m = self.get_map(map_id)
        if name is not None:
            self.log.append(("maps.rename", map_id, name))
            m["name"] = name
            return m
        self.log.append(("maps.update", map_id, sorted(room_bounds) if room_bounds is not None else None, stack))
        if room_bounds is not None:
            m["room_bounds"] = room_bounds
        if stack is not None:
            m["stack"] = stack
        return m

    def get_map(self, map_id):
        return next((m for m in self.data["maps"] if m["id"] == map_id), None)

    def list_maps(self):
        return list(self.data["maps"])

    async def async_replace_image(self, map_id, png_base64, width, height, crop=None, skip_frac_renorm=False):
        self.log.append(("maps.replace", map_id, width, height, skip_frac_renorm, len(png_base64) > 0))
        return self.get_map(map_id)

    async def async_add_map(self, name, filename, mime, width, height, png_base64, floor_id):
        self.log.append(("maps.add", name, filename, mime, width, height, floor_id, len(png_base64) > 0))
        info = {"id": "m_new", "floor_id": floor_id, "image": {"sha256": "bb", "width": width, "height": height}}
        self.data["maps"].append(info)
        return info


def _hass(tmp_path, log, users=None):
    users = users or {}

    async def _get_user(uid):
        return users.get(uid)

    async def _job(fn, *args):
        return fn(*args)

    registered = {}
    hass = SimpleNamespace(
        data={DOMAIN: {DATA_CALIBRATION: _Cal(log), DATA_FABRIC: _Fab(log), DATA_MODEL: _Model(log),
                       DATA_MAPS: _Maps(log)}},
        config=SimpleNamespace(config_dir=str(tmp_path)),
        states=SimpleNamespace(get=lambda eid: eid if eid in {"light.a", "fan.kitchen", "light.kitchen_sink"} else None),
        auth=SimpleNamespace(async_get_user=_get_user),
        async_add_executor_job=_job,
        services=SimpleNamespace(async_register=lambda d, name, fn, **kw: registered.__setitem__(name, (fn, kw))))
    img = tmp_path / "padspan_ha" / "import"
    img.mkdir(parents=True, exist_ok=True)
    (img / "site.png").write_bytes(_png(40, 110))
    return hass, registered


@pytest.fixture(autouse=True)
def _measure(monkeypatch):
    import custom_components.padspan_ha.ws_fabric as WF

    async def _write(hass, map_id, transform):
        hass.log.append(("measure", map_id, transform))
        hass.data[DOMAIN][DATA_MODEL].transforms[map_id] = {k: v for k, v in transform.items() if k != "floor_id"}
        return transform
    monkeypatch.setattr(WF, "async_write_measured_transform", _write)


def test_a_plan_with_a_bad_field_is_refused_by_name() -> None:
    cases = [
        ({"move": {"upstairs": [1, 0, 0, 0, 1]}}, "move.upstairs"),
        ({"maps": [{"floor_id": "upstairs", "placement": dict(PLACE, scale_x_m=0.0), "map_id": "m"}]}, "scales"),
        ({"maps": [{"floor_id": "upstairs", "placement": PLACE}]}, "map_id to keep or an image"),
        ({"maps": [{"floor_id": "upstairs", "map_id": "m", "placement": dict(PLACE, origin_x_m=float("nan"))}]},
         "origin_x_m"),
        ({"rooms": {"upstairs": {"Hall": [[0, 0], [1, 0]]}}}, "three or more points"),
        ({"rooms": {"upstairs": {"Hall": [[0, 0], [1, 0], [1, 1]]}, "outside": {"Hall": [[0, 0], [1, 0], [1, 1]]}}},
         "one floor only"),
        ({"floors": [{"base_elevation_m": 1.0}]}, "floors[0]"),
    ]
    for raw, words in cases:
        with pytest.raises(HI.PlanError, match=re.escape(words)):
            HI.parse_plan(raw)
    assert HI.parse_plan(_plan())["floors"][2] == {"id": "outside", "base_elevation_m": 2.2744}


def test_the_move_takes_only_the_listed_floors_and_keeps_every_other_field(tmp_path) -> None:
    fab = _Fab([])
    counts = HI.move_placed(fab.data, {"upstairs": [1.0, 0.0, 0.5, 0.0, 2.0, -1.0]})
    assert counts == {"receivers": 1, "beacons": 1, "lights": 1, "walls": 1}
    assert fab.data["scanner_positions_m"]["rx1"] == {"x_m": 2.5, "y_m": 7.0, "z_m": 1.2, "floor_id": "upstairs",
                                                      "map_id": None}
    assert fab.data["scanner_positions_m"]["rx2"]["x_m"] == 2.0            # downstairs: not listed, not moved
    assert fab.data["beacon_positions_m"]["b1"]["room"] == "Kitchen"
    assert fab.data["light_positions_m"]["light.a"] == {"x_m": 3.5, "y_m": 5.0, "floor_id": "upstairs", "shape": "bulb"}
    assert fab.data["rf_barriers_m"][0]["points_m"] == [[1.5, 1.0], [2.5, 1.0]]


def test_a_dry_run_counts_each_change_and_writes_nothing(tmp_path) -> None:
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    before = json.loads(json.dumps(hass.data[DOMAIN][DATA_FABRIC].data))
    rep = _run(HI.async_house_import(hass, HI.parse_plan(_plan()), dry_run=True))
    assert log == []
    assert hass.data[DOMAIN][DATA_FABRIC].data == before
    assert rep["calibration_points"] == 2
    assert rep["moved"] == {"receivers": 1, "beacons": 1, "lights": 1, "walls": 1}
    assert rep["maps_kept"] == ["m_up"]
    assert rep["maps_added"] == [{"name": "Site", "floor_id": "outside", "size": (40, 110)}]
    assert rep["rooms_removed"] == {"upstairs": ["Living Room"], "outside": []}
    assert rep["rooms_written"] == {"upstairs": ["Kitchen"], "outside": ["Garage"]}


def test_the_import_writes_each_step_in_order(tmp_path) -> None:
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    rep = _run(HI.async_house_import(hass, HI.parse_plan(_plan()), dry_run=False))
    kinds = [e[0] for e in log]
    assert kinds == ["cal.clear_all", "fab.save", "mdl.reanchor", "maps.add", "measure", "mdl.floors",
                     "mdl.remove_room", "maps.update", "fab.correct_room", "maps.update", "fab.correct_room",
                     "mdl.rederive", "cal.remap", "mdl.rederive", "cal.remap", "mdl.rederive", "cal.remap",
                     "maps.save"]
    saved = log[1][1]
    assert saved["scanner_positions_m"]["rx1"]["x_m"] == pytest.approx(1.9948)
    assert log[2] == ("mdl.reanchor", "m_up", PLACE)
    assert log[3] == ("maps.add", "Site", "site.png", "image/png", 40, 110, "outside", True)
    assert log[4][1] == "m_new" and log[4][2]["floor_id"] == "outside" and log[4][2]["scale_x_m"] == 25.9
    assert log[6] == ("mdl.remove_room", "Living Room")
    assert ("fab.correct_room", "outside", "Garage", [[6.5, 15.3], [16.1, 15.3], [16.1, 23.2], [6.5, 23.2]]) in log
    assert rep["maps_added_ids"] == ["m_new"]


def test_each_room_is_its_map_s_own_shape_first_and_the_saved_layout_is_stamped_from_it(tmp_path) -> None:
    """The panel's flow (Projects T0389 A212): a room is drawn on a map (`room_bounds`, fractions of its picture), and
    the Rooms tab's commit writes what the map's placement gives back from those fractions into the saved layout, with
    the map, its placement and its picture as the stamp. A map's old room shapes go: the floor's rooms are the file's."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    _run(HI.async_house_import(hass, HI.parse_plan(_plan()), dry_run=False))
    maps = hass.data[DOMAIN][DATA_MAPS]
    up = maps.get_map("m_up")["room_bounds"]
    assert set(up) == {"Kitchen"}                               # "Old" went with the replace
    assert up["Kitchen"]["points"][1] == [pytest.approx(8.5 / 8.59, abs=1e-6), 0.0]
    garage = maps.get_map("m_new")["room_bounds"]["Garage"]["points"]
    assert garage[0] == [pytest.approx(11.5 / 25.9, abs=1e-6), pytest.approx(15.3 / 73.5, abs=1e-6)]
    stamps = hass.data[DOMAIN][DATA_FABRIC].stamps
    assert stamps["Kitchen"] == ("m_up", PLACE, {"sha256": "aa", "w": 30, "h": 40})
    assert stamps["Garage"][0] == "m_new" and stamps["Garage"][2] == {"sha256": "bb", "w": 40, "h": 110}
    assert stamps["Garage"][1]["scale_x_m"] == 25.9


def test_a_room_that_the_plan_puts_on_another_floor_moves_with_what_stands_in_it(tmp_path) -> None:
    """A room that the saved layout holds on one floor and the plan lists on another moves (Projects T0389 A217). Its
    shape leaves the old floor and the room is written on the new one. Its settings and its receivers' room take the
    new floor, and each receiver, beacon, light, wall and calibration point inside it on the old floor goes along. A
    calibration point keeps its map. Nothing of the room is deleted: a removal takes its settings and its receivers."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    fab = hass.data[DOMAIN][DATA_FABRIC]
    outline = [[6.5, 15.3], [16.1, 15.3], [16.1, 23.2], [6.5, 23.2]]
    deck = [[0.0, 0.0], [3.0, 0.0], [3.0, 3.0]]
    fab.data["floors"]["outside"] = {"rooms": {"Garage": {"type": "poly", "points_m": outline, "floor_id": "outside"},
                                               "Deck": {"type": "poly", "points_m": deck, "floor_id": "outside"}}}
    fab.data["scanner_positions_m"]["rx3"] = {"x_m": 7.0, "y_m": 16.0, "floor_id": "outside"}
    fab.data["scanner_positions_m"]["rx4"] = {"x_m": 1.0, "y_m": 1.0, "floor_id": "outside"}        # on the deck
    fab.data["beacon_positions_m"]["b2"] = {"x_m": 16.12, "y_m": 20.0, "floor_id": "outside"}       # on the edge
    fab.data["light_positions_m"]["light.g"] = {"x_m": 10.0, "y_m": 20.0, "floor_id": "outside"}
    fab.data["rf_barriers_m"] += [{"id": "w2", "floor_id": "outside", "points_m": [[6.5, 15.3], [16.1, 15.3]]},
                                  {"id": "w3", "floor_id": "outside", "points_m": [[6.5, 15.3], [3.0, 15.3]]}]
    cal = hass.data[DOMAIN][DATA_CALIBRATION]
    cal.data = {"points": [{"id": "p1", "x_m": 8.0, "y_m": 18.0, "floor_id": "outside", "map_id": "m_site"},
                           {"id": "p2", "x_m": 2.0, "y_m": 2.0, "floor_id": "outside", "map_id": "m_site"},
                           {"id": "p3", "x_m": 8.0, "y_m": 18.0, "floor_id": "upstairs", "map_id": "m_up"}]}
    mdl = hass.data[DOMAIN][DATA_MODEL]
    mdl.data = {"room_meta": {"Garage": {"floor_id": "outside", "color": "#808080"}},
                "scanners": {"AA": {"room": "Garage", "floor_id": "outside", "source_type": "manual"},
                             "BB": {"room": "Deck", "floor_id": "outside", "source_type": "ha_sync"}}}
    plan = HI.parse_plan(_plan(erase_calibration=False, move={}, floors=[], maps=[],
                               rooms={"garage": {"Garage": outline}, "outside": {"Deck": deck}}))
    dry = _run(HI.async_house_import(hass, plan, dry_run=True))
    assert log == []
    assert fab.data["scanner_positions_m"]["rx3"]["floor_id"] == "outside"
    assert dry["rooms_moved"] == {"Garage": {"from": "outside", "to": "garage"}}
    assert dry["rooms_removed"] == {"garage": [], "outside": []}
    assert dry["carried"] == {"receivers": 1, "beacons": 1, "lights": 1, "walls": 1, "calibration_points": 1}
    _run(HI.async_house_import(hass, plan, dry_run=False))
    kinds = [e[0] for e in log]
    assert "mdl.remove_room" not in kinds
    assert kinds.index("fab.remove_room") < kinds.index("fab.correct_room")
    assert ("fab.correct_room", "garage", "Garage", outline) in log
    assert "Garage" not in fab.data["floors"]["outside"]["rooms"]
    assert mdl.data["room_meta"]["Garage"] == {"floor_id": "garage", "color": "#808080"}
    assert {k: v["floor_id"] for k, v in mdl.data["scanners"].items()} == {"AA": "garage", "BB": "outside"}
    assert {k: v["floor_id"] for k, v in fab.data["scanner_positions_m"].items() if k in ("rx3", "rx4")} == {
        "rx3": "garage", "rx4": "outside"}
    assert fab.data["beacon_positions_m"]["b2"]["floor_id"] == "garage"
    assert fab.data["light_positions_m"]["light.g"]["floor_id"] == "garage"
    assert {b["id"]: b["floor_id"] for b in fab.data["rf_barriers_m"] if b["id"] in ("w2", "w3")} == {
        "w2": "garage", "w3": "outside"}
    assert {p["id"]: (p["floor_id"], p["map_id"]) for p in cal.data["points"]} == {
        "p1": ("garage", "m_site"), "p2": ("outside", "m_site"), "p3": ("upstairs", "m_up")}
    assert "mdl.save" in kinds and "cal.save" in kinds and "cal.rf_points_changed" in kinds


def test_a_room_beyond_its_map_s_picture_is_refused(tmp_path) -> None:
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    plan = _plan(rooms={"upstairs": {"Porch": [[8.0, 0.0], [9.5, 0.0], [9.5, 2.0], [8.0, 2.0]]}})
    with pytest.raises(HI.PlanError, match="beyond the picture"):
        _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    # Refused before any room was touched.
    assert not any(e[0] in ("mdl.remove_room", "fab.correct_room", "mdl.floors") for e in log)
    assert "Old" in hass.data[DOMAIN][DATA_MAPS].get_map("m_up")["room_bounds"]


def test_a_map_s_stack_takes_its_level(tmp_path) -> None:
    """The outside lies on the upstairs storey: its map's stack says so (`z_level`), or the 3D view stacks it with
    the basement."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    plan = _plan()
    plan["maps"][1]["stack"] = {"z_level": 1, "ceiling_height_m": 2.4}
    rep = _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    assert ("maps.update", "m_new", None, {"z_level": 1, "ceiling_height_m": 2.4}) in log
    assert rep["stacks"] == {"Site": {"z_level": 1, "ceiling_height_m": 2.4}}
    with pytest.raises(HI.PlanError, match="whole number"):
        HI.parse_plan(dict(plan, maps=[dict(plan["maps"][1], stack={"z_level": 1.5})]))


def test_a_kept_map_takes_a_new_image_and_the_plan_placement_whatever_its_shape(tmp_path) -> None:
    """A kept map with an image gets that picture as the panel's Replace Image gives it, and then the plan's
    placement: re-anchored while the model kept a placement, or written as a measured one where a picture of another
    shape left the map with none."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    (tmp_path / "padspan_ha" / "import" / "up.png").write_bytes(_png(30, 40))
    (tmp_path / "padspan_ha" / "import" / "down.png").write_bytes(_png(31, 40))
    hass.data[DOMAIN][DATA_MODEL].drop_on_recompute = {"m_down"}
    plan = _plan(erase_calibration=False, move={}, floors=[], rooms={},
                 maps=[{"map_id": "m_up", "floor_id": "upstairs", "image": "padspan_ha/import/up.png",
                        "placement": PLACE},
                       {"map_id": "m_down", "floor_id": "downstairs", "image": "padspan_ha/import/down.png",
                        "placement": dict(PLACE, origin_x_m=-0.055, scale_x_m=8.65)}])
    dry = _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=True))
    assert dry["maps_new_image"] == [{"map_id": "m_up", "size": (30, 40)}, {"map_id": "m_down", "size": (31, 40)}]
    assert log == []
    _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    assert log[:6] == [("maps.replace", "m_up", 30, 40, True, True), ("mdl.recompute", "m_up"),
                       ("mdl.reanchor", "m_up", PLACE),
                       ("maps.replace", "m_down", 31, 40, True, True), ("mdl.recompute", "m_down"),
                       ("measure", "m_down", {**dict(PLACE, origin_x_m=-0.055, scale_x_m=8.65),
                                              "floor_id": "downstairs"})]


def test_a_kept_map_takes_the_name_that_the_plan_gives_it(tmp_path) -> None:
    """A kept map whose entry names a name takes it, through the maps store's own update (Projects T0389 A222), so a
    map drawn again from a newer model says so. A kept map with no name keeps its own, and a new map's name is the
    name it is added with, never a rename."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    plan = _plan(erase_calibration=False, move={}, floors=[], rooms={})
    plan["maps"][0]["name"] = "Upstairs (site-v16)"
    plan["maps"].append({"map_id": "m_down", "floor_id": "downstairs", "placement": PLACE})
    dry = _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=True))
    assert dry["maps_renamed"] == {"m_up": "Upstairs (site-v16)"}
    assert log == []
    _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    assert [e for e in log if e[0] == "maps.rename"] == [("maps.rename", "m_up", "Upstairs (site-v16)")]
    maps = hass.data[DOMAIN][DATA_MAPS]
    assert maps.get_map("m_up")["name"] == "Upstairs (site-v16)" and "name" not in maps.get_map("m_down")


def test_a_kept_map_that_does_not_exist_stops_the_import_before_any_write(tmp_path) -> None:
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    plan = _plan(maps=[{"map_id": "gone", "floor_id": "upstairs", "placement": PLACE}])
    with pytest.raises(HI.PlanError, match="no such map"):
        _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    assert log == []


def test_the_action_reads_a_file_under_the_config_folder_and_runs_dry_by_default(tmp_path) -> None:
    log: list = []
    hass, reg = _hass(tmp_path, log, users={"u1": SimpleNamespace(is_admin=False)})
    hass.log = log
    HI.register_services(hass)
    fn, kw = reg["house_import"]
    assert "supports_response" in kw
    (tmp_path / "padspan_ha" / "import" / "house.json").write_text(json.dumps(_plan()), encoding="utf-8")
    data = vol.Schema(HI.HOUSE_IMPORT_FIELDS)({"file": "padspan_ha/import/house.json"})
    assert data["dry_run"] is True
    rep = _run(fn(SimpleNamespace(data=data, context=SimpleNamespace(user_id=None))))
    assert rep["dry_run"] is True and log == []
    from homeassistant.exceptions import HomeAssistantError, Unauthorized
    with pytest.raises(Unauthorized):
        _run(fn(SimpleNamespace(data=data, context=SimpleNamespace(user_id="u1"))))
    outside = SimpleNamespace(data={"file": "../secrets.yaml", "dry_run": True}, context=SimpleNamespace(user_id=None))
    (tmp_path.parent / "secrets.yaml").write_text("{}", encoding="utf-8")
    with pytest.raises(HomeAssistantError, match="under the config folder"):
        _run(fn(outside))


def _fab_with_walls(hass, log):
    """The fabric fake, with the Open edges tool's write and the barriers of one floor: a metal wall and an old open
    edge upstairs, and an open edge downstairs."""
    fab = hass.data[DOMAIN][DATA_FABRIC]
    fab.data["rf_barriers_m"] = [
        {"id": "bar_metal001", "name": "Wall 1", "material": "metal", "floor_id": "upstairs", "points_m": [[0, 0], [1, 0]]},
        {"id": "bar_open0001", "name": "Open edge — Old", "material": "open", "floor_id": "upstairs",
         "points_m": [[0, 1], [1, 1]]},
        {"id": "bar_open0002", "name": "Open edge — Down", "material": "open", "floor_id": "downstairs",
         "points_m": [[0, 2], [1, 2]]}]

    def _norm(b):
        return None if not b.get("name") else {**b, "id": b.get("id") or "bar_new00000"}

    async def _update(set_barriers=None, remove_barrier_ids=None, op=""):
        log.append(("fab.spatial", [b["id"] for b in set_barriers or []], sorted(remove_barrier_ids or []), op))

    fab._norm_barrier = _norm
    fab.async_spatial_update = _update
    return fab


EDGE = {"id": "bar_aa11bb22", "name": "Open edge — Kitchen", "floor_id": "upstairs", "points_m": [[4.3, 2.3], [4.3, 4.4]]}


def test_open_edges_replace_the_floor_s_old_open_edges_and_keep_its_walls(tmp_path) -> None:
    """Live Aboard draws a wall along every room edge, so a boundary with no wall in the house is an open edge: a wall
    barrier of material open, 0 dB, no rail (the Open edges tool's record). The plan's edges replace the open edges of
    the floors it names; a solid wall, and another floor's open edge, stay."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    _fab_with_walls(hass, log)
    plan = _plan(erase_calibration=False, move={}, rooms={}, floors=[], open_edges=[EDGE])
    parsed = HI.parse_plan(plan)
    assert parsed["open_edges"][0] == {**EDGE, "material": "open", "attenuation_dbm": 0.0, "rail": "none"}
    dry = _run(HI.async_house_import(hass, parsed, dry_run=True))
    assert dry["open_edges"] == {"upstairs": 1} and dry["open_edges_replaced"] == 1
    assert not any(e[0] == "fab.spatial" for e in log)
    _run(HI.async_house_import(hass, parsed, dry_run=False))
    assert ("fab.spatial", ["bar_aa11bb22"], ["bar_open0001"], "open_edges") in log
    with pytest.raises(HI.PlanError, match="two points"):
        HI.parse_plan(_plan(open_edges=[dict(EDGE, points_m=[[0, 0]])]))


WALL = {"id": "bar_0a1b2c3d", "name": "Model wall 1", "floor_id": "downstairs", "material": "concrete",
        "attenuation_dbm": 8, "points_m": [[0.0, 0.0], [8.6, 0.0]]}


def test_walls_are_set_by_id_and_a_later_import_removes_only_the_ids_it_names(tmp_path) -> None:
    """The model's walls as signal walls (Projects T0389 A219): each with its id, material and loss, through the
    fabric's own spatial update, as the Signal walls tool writes one. A wall whose id the fabric holds is replaced.
    remove_walls takes away the ids that a later import names and the fabric holds. Every other wall stays."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    _fab_with_walls(hass, log)
    second = dict(WALL, id="bar_metal001", name="Model wall 2", material="custom", attenuation_dbm=3)
    plan = _plan(erase_calibration=False, move={}, rooms={}, floors=[], walls=[WALL, second],
                 remove_walls=["bar_99999999", "bar_open0002"])
    parsed = HI.parse_plan(plan)
    assert parsed["walls"][0] == {**WALL, "attenuation_dbm": 8.0}
    dry = _run(HI.async_house_import(hass, parsed, dry_run=True))
    assert dry["walls"] == {"downstairs": 2} and dry["walls_replaced"] == 1 and dry["walls_removed"] == 1
    assert not any(e[0] == "fab.spatial" for e in log)
    _run(HI.async_house_import(hass, parsed, dry_run=False))
    assert ("fab.spatial", ["bar_0a1b2c3d", "bar_metal001"], ["bar_open0002"], "walls") in log
    for bad, words in ((dict(WALL, material="open"), "material"), (dict(WALL, id="wall 1"), "id"),
                       ({k: v for k, v in WALL.items() if k != "attenuation_dbm"}, "attenuation_dbm"),
                       (dict(WALL, attenuation_dbm=31), "attenuation_dbm"), (dict(WALL, points_m=[[0, 0]]), "two or more")):
        with pytest.raises(HI.PlanError, match=re.escape(words)):
            HI.parse_plan(_plan(walls=[bad]))
    with pytest.raises(HI.PlanError, match="remove_walls"):
        HI.parse_plan(_plan(remove_walls=["Wall 1"]))


DOOR = {"kind": "door", "floor_id": "upstairs", "a_m": [4.195, 0.075], "b_m": [3.395, 0.075], "head_m": 2.032,
        "hinge": "left", "swing": "in", "type": "hinged"}
STAIRS = {"id": "fur_c27cf72d", "recipe": {"kind": "stairs", "params": {"shape": "straight", "turn": "left",
                                                                      "style": "closed", "rail": "both",
                                                                      "to_floor": "upstairs"},
                                           "colors": [], "width_m": 0.86, "depth_m": 2.79, "height_m": 2.63},
          "label": "Basement stairs", "floor_id": "downstairs", "origin": "import", "x_m": 6.11, "y_m": 4.93,
          "z_m": 0.0, "rotation": 270.0, "entity_id": None}


class _Store3d:
    def __init__(self, log):
        from custom_components.padspan_ha.house3d_store import empty
        self.log, self.data, self.lock = log, empty(), asyncio.Lock()

    async def async_write(self, new):
        self.log.append(("house3d.write", sorted(new["openings"]), sorted(new["pieces"])))
        self.data = new
        return True


def _with_house3d(monkeypatch, log, on=True, pro=True):
    import custom_components.padspan_ha.house3d_store as H3
    import custom_components.padspan_ha.ws_common as WC
    store = _Store3d(log)

    async def _get(hass):
        return store
    monkeypatch.setattr(H3, "async_get_store", _get)
    monkeypatch.setattr(H3, "enabled", lambda hass: on)
    monkeypatch.setattr(WC, "_tier_at_least", lambda hass, tier: pro)
    return store


def test_live_aboard_s_doors_and_stairs_pass_the_editor_s_checks_and_its_conditions(tmp_path, monkeypatch) -> None:
    """Live Aboard's file takes the openings and pieces through house3d_store.apply_edit, the 3D editor's Save, and
    only on its conditions: Live Aboard on, and PadSpan Pro. A dry run checks the entries and writes nothing."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    plan = _plan(erase_calibration=False, move={}, rooms={}, floors=[],
                 house3d={"openings": {"door_ab6102bd": DOOR}, "pieces": {"fur_c27cf72d": STAIRS}})
    store = _with_house3d(monkeypatch, log)
    dry = _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=True))
    assert dry["house3d"] == {"openings": 1, "pieces": 1} and not any(e[0] == "house3d.write" for e in log)
    _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    assert ("house3d.write", ["door_ab6102bd"], ["fur_c27cf72d"]) in log
    assert store.data["openings"]["door_ab6102bd"]["hinge"] == "left"
    assert store.data["pieces"]["fur_c27cf72d"]["recipe"]["params"]["to_floor"] == "upstairs"


def test_a_bad_3d_entry_or_a_missing_condition_stops_before_any_write(tmp_path, monkeypatch) -> None:
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    bad = _plan(house3d={"openings": {"door_ab6102bd": dict(DOOR, hinge="up")}})
    _with_house3d(monkeypatch, log)
    with pytest.raises(HI.PlanError, match="house3d"):
        _run(HI.async_house_import(hass, HI.parse_plan(bad), dry_run=False))
    assert log == []
    good = _plan(house3d={"openings": {"door_ab6102bd": DOOR}})
    _with_house3d(monkeypatch, log, on=False)
    with pytest.raises(HI.PlanError, match="Live Aboard is off"):
        _run(HI.async_house_import(hass, HI.parse_plan(good), dry_run=True))
    _with_house3d(monkeypatch, log, pro=False)
    with pytest.raises(HI.PlanError, match="PadSpan Pro"):
        _run(HI.async_house_import(hass, HI.parse_plan(good), dry_run=True))
    assert log == []
    with pytest.raises(HI.PlanError, match="only openings, pieces and lights"):
        HI.parse_plan(_plan(house3d={"figures": {}}))


def _lights_plan(lights, **over) -> dict:
    return _plan(erase_calibration=False, move={}, maps=[], rooms={}, floors=[], lights=lights, **over)


def _placement(monkeypatch, allowed=True):
    import custom_components.padspan_ha.ws_common as WC
    seen: list = []

    def _tier(hass, tier):
        seen.append(tier)
        return allowed
    monkeypatch.setattr(WC, "_tier_at_least", _tier)
    return seen


def test_light_pins_move_to_the_plan_s_spot_and_keep_their_looks_and_height(tmp_path, monkeypatch) -> None:
    """Projects T0389 A223: the plan's `lights` set each device's pin (a light, a fan, a sensor or a lock) in metres
    on its floor, as the panel's drag does: its looks and its height stay. A dry run counts them and writes nothing.
    The placement tier gates it, as it gates the drag."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    seen = _placement(monkeypatch)
    plan = _lights_plan({"light.a": {"x_m": 6.275, "y_m": 3.215, "floor_id": "upstairs"},
                         "fan.kitchen": {"x_m": 6.275, "y_m": 3.215, "floor_id": "upstairs"}})
    dry = _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=True))
    assert dry["lights"] == {"moved": ["light.a"], "placed": ["fan.kitchen"]}
    assert not any(e[0] == "mdl.light" for e in log)
    assert seen and set(seen) <= {"free", "bright"}
    _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    mdl = hass.data[DOMAIN][DATA_MODEL]
    assert mdl.lights["light.a"] == {"x_m": 6.275, "y_m": 3.215, "floor_id": "upstairs", "color": "#fbbf24",
                                     "shape": "bulb", "rotation": 15.0, "width_cm": 40.0, "height_cm": None,
                                     "margin_cm": None, "label": "A", "z_kept": True}
    assert mdl.lights["fan.kitchen"]["x_m"] == 6.275 and mdl.lights["fan.kitchen"]["shape"] == ""
    assert ("mdl.light", "fan.kitchen", 6.275, 3.215, "upstairs") in log


def test_a_bad_light_pin_an_unknown_device_or_floor_or_tier_stops_before_any_write(tmp_path, monkeypatch) -> None:
    for lights, word in (([], "lights: an object"), ({"switch.x": {"x_m": 1, "y_m": 1, "floor_id": "upstairs"}},
                                                     "a light, fan"),
                         ({"light.a": {"x_m": 1, "floor_id": "upstairs"}}, "lights.light.a"),
                         ({"light.a": {"x_m": 1, "y_m": "a", "floor_id": "upstairs"}}, "finite"),
                         ({"light.a": {"x_m": 1, "y_m": 1}}, "floor_id")):
        with pytest.raises(HI.PlanError, match=re.escape(word)):
            HI.parse_plan(_lights_plan(lights))
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    _placement(monkeypatch)
    for lights, word in (({"light.nope": {"x_m": 1, "y_m": 1, "floor_id": "upstairs"}}, "no such entity"),
                         ({"light.a": {"x_m": 1, "y_m": 1, "floor_id": "attic"}}, "no floor attic")):
        with pytest.raises(HI.PlanError, match=word):
            _run(HI.async_house_import(hass, HI.parse_plan(_lights_plan(lights)), dry_run=False))
    _placement(monkeypatch, allowed=False)
    with pytest.raises(HI.PlanError, match="placing a device"):
        _run(HI.async_house_import(hass, HI.parse_plan(_lights_plan(
            {"light.a": {"x_m": 1, "y_m": 1, "floor_id": "upstairs"}})), dry_run=True))
    assert log == []


def test_remove_lights_takes_each_named_pin_away_and_names_one_with_no_pin(tmp_path, monkeypatch) -> None:
    """Projects T0389 A230: `remove_lights` takes a device's pin away as the panel's un-place does, on the placement
    tier, also for an entity that Home Assistant no longer holds. A name with no pin is reported and left alone. A dry
    run counts and writes nothing."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    seen = _placement(monkeypatch)
    plan = _lights_plan({"fan.kitchen": {"x_m": 1.0, "y_m": 2.0, "floor_id": "upstairs"}},
                        remove_lights=["light.a", "light.never_placed"])
    dry = _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=True))
    assert dry["lights"] == {"moved": [], "placed": ["fan.kitchen"], "removed": ["light.a"],
                             "not_placed": ["light.never_placed"]}
    assert not any(e[0] in ("mdl.light", "mdl.light_remove") for e in log)
    assert seen and set(seen) <= {"free", "bright"}
    _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    mdl = hass.data[DOMAIN][DATA_MODEL]
    assert ("mdl.light_remove", "light.a") in log and ("mdl.light_remove", "light.never_placed") not in log
    assert "light.a" not in mdl.lights and mdl.lights["fan.kitchen"]["x_m"] == 1.0
    # Only removals: the tier still gates them, and a refused tier writes nothing.
    log.clear()
    _placement(monkeypatch, allowed=False)
    with pytest.raises(HI.PlanError, match="placing a device"):
        _run(HI.async_house_import(hass, HI.parse_plan(_lights_plan({}, remove_lights=["fan.kitchen"])), dry_run=False))
    assert log == []


def test_a_bad_remove_lights_entry_stops_at_the_parse() -> None:
    for gone, word in (("light.a", "remove_lights: a list"), (["switch.x"], "a light, fan"),
                       (["light.a"], "also places it")):
        with pytest.raises(HI.PlanError, match=re.escape(word)):
            HI.parse_plan(_lights_plan({"light.a": {"x_m": 1, "y_m": 1, "floor_id": "upstairs"}}, remove_lights=gone))


def test_live_aboard_s_light_kinds_pass_the_editor_s_checks(tmp_path, monkeypatch) -> None:
    """A light's kind in Live Aboard's file (house3d lights, as its Heights tool stores it), through apply_edit."""
    log: list = []
    hass, _reg = _hass(tmp_path, log)
    hass.log = log
    store = _with_house3d(monkeypatch, log)
    plan = _plan(erase_calibration=False, move={}, maps=[], rooms={}, floors=[],
                 house3d={"lights": {"fan.kitchen": {"kind": "fan"}, "light.a": {"kind": "glow"}}})
    dry = _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=True))
    assert dry["house3d"] == {"lights": 2}
    _run(HI.async_house_import(hass, HI.parse_plan(plan), dry_run=False))
    assert store.data["lights"]["fan.kitchen"] == {"kind": "fan"} and store.data["lights"]["light.a"] == {"kind": "glow"}
    with pytest.raises(HI.PlanError, match="house3d"):
        _run(HI.async_house_import(hass, HI.parse_plan(_plan(house3d={"lights": {"light.a": {"kind": "Bad Kind"}}})),
                                   dry_run=True))


def test_the_action_is_described_in_services_yaml() -> None:
    services = yaml.safe_load((ROOT / "services.yaml").read_text(encoding="utf-8"))
    assert set(services["house_import"]["fields"]) == {"file", "dry_run"}
    assert services["house_import"]["fields"]["dry_run"]["default"] is True
