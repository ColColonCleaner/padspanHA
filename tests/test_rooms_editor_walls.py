# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Moving a wall in the Rooms editor keeps what is linked to it.

fabric_rf_barrier_set replaces the stored wall by id. The Rooms editor sent
id, name, material, attenuation, floor and points only, so dragging one
corner of a door's wall erased its contact sensor, opener, lock and Invert.
tests/js/maps_layout_rooms.mjs draws the Layout tab in node and presses its
buttons (T0389).
"""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

import pytest

_MAPS = (Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha"
         / "www" / "padspan-ha" / "views" / "maps.js")


@pytest.fixture(scope="module")
def layout() -> dict:
    """tests/js/maps_layout_rooms.mjs draws Mapping → Layout (maps.js _roomsTab) and presses its buttons (T0389)."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    res = subprocess.run([node, str(Path(__file__).parent / "js" / "maps_layout_rooms.mjs"), str(_MAPS.parent)],
                         capture_output=True, text=True, encoding="utf-8", timeout=120)
    lines = [ln for ln in res.stdout.strip().splitlines() if ln.startswith("{")]
    assert lines, res.stderr[-3000:]
    return json.loads(lines[-1])


def test_moved_wall_is_sent_as_the_stored_record_with_new_points(layout):
    """Save corrections sends a dragged door wall as its stored record with the new points: its contact sensor,
    opener, lock and Invert stay. A payload of id, name, material and points alone fails."""
    save = {k: v for k, v in layout["cases"].items() if k.startswith("save:")}
    assert len(save) == 2 and all(v == "ok" for v in save.values()), save


def test_moved_is_decided_by_id_not_list_position(layout):
    """A wall removed elsewhere while the draft is open moves no other wall, and a wall dragged counts once. With
    walls matched by their place in the list, both fail."""
    walls = {k: v for k, v in layout["cases"].items() if k.startswith("walls:")}
    assert len(walls) == 3 and all(v == "ok" for v in walls.values()), walls


def test_add_and_delete_room_keep_the_open_draft(layout):
    """Add room and Delete room nulled _roomsDraftFloorId, and the next render
    re-copied everything from the model - every unsaved corner, scanner and
    wall drag gone, with no warning. Run: a corner moved and not saved
    survives Add room, Delete room and the next draw; the new room joins the
    draft, and only the deleted one leaves it."""
    rooms = {k: v for k, v in layout["cases"].items() if k.startswith(("layout:", "add:", "delete:"))}
    assert len(rooms) == 9 and all(v == "ok" for v in rooms.values()), rooms
