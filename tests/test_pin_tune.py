# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The pinned beacons teach the radio model (pin_tune.py, kind "pins" of fabric_judge.py and fabric_refresh.py, T0389).

The owner, 2026-12-16: "With learning enabled I would expect the dotted lines from pinned beacons (regular or receiver)
to be considered error/innaccuracy and the learning process works to adjust the model such that those error/innaccuracy
distances are as small as possible. If the RF environment changes, the devices themselves have not moved, so the model
knows to keep retraining and adjusting toward the known pinned real state of the world."

tests/test_radio_model.py's made-up house, whose receivers read 6dB low (b) to 4dB high (c), with pinned beacons at
fixed spots. Everything runs the real solver (heldout.SpatialSite.locate).
"""

from __future__ import annotations

import json
import random
import shutil
import subprocess
from pathlib import Path

import pytest

from custom_components.padspan_ha import fabric_judge as fj
from custom_components.padspan_ha import fabric_refresh as fr
from custom_components.padspan_ha import pin_tune as pt
from custom_components.padspan_ha import radio_model as rm
from custom_components.padspan_ha.const import DATA_SETTINGS, DOMAIN
from custom_components.padspan_ha.heldout import evaluate
from tests.test_radio_model import ROOMS, _house, _pt, _settle, _site, _walked

SPOTS = [(2.0, 2.0), (9.0, 2.0), (2.0, 7.0), (9.5, 7.0), (6.0, 6.5), (4.0, 4.0), (10.5, 4.5), (1.0, 4.5)]


def _pins(copies=4, seed=7, shift=0.0):
    """A pinned beacon at each spot, of the usual strength, with its automatic points every ten minutes."""
    rng = random.Random(seed)
    out = []
    for k, (x, y) in enumerate(SPOTS):
        for i in range(copies):
            p = _pt(i, f"tag{k}", x, y, rng, label=f"[auto] tag{k}", n=2.5)
            for r in p["scanner_readings"]:
                r["mean_rssi"] = round(r["mean_rssi"] + shift, 1)
            p["id"] = f"tag{k}-{i}-{shift}"
            out.append(p)
    return out


def _visits(points):
    return pt.pin_visits(rm.visits(points))


def test_the_pins_error_falls_and_the_offsets_go_the_receivers_way():
    site, pins = _site(), _visits(_pins())
    assert len(pins) == len(SPOTS)
    before = pt.errors(site, pins, {})
    tuned = pt.tune(site, pins)
    after = pt.errors(site, pins, tuned)
    assert sum(after) < 0.7 * sum(before)
    # b reads 6dB low and c 4dB high: their offsets go that way.
    assert tuned["b"][0] < 0 < tuned["c"][0]
    assert all(pt.SLOPES[0] <= n <= pt.SLOPES[-1] and v in pt.GRID_DB for v, n in tuned.values())


def test_too_few_pins_teach_nothing_and_a_receiver_no_pin_hears_stays():
    site = _site()
    assert pt.tune(site, _visits(_pins())[:pt.MIN_PINS - 1]) == {}
    far = _site(z=(40.0, 40.0))
    assert "z" not in pt.tune(far, _visits(_pins())) and pt.fits(far, {})["z"] == (-59.0, 2.5)


def test_the_test_judges_pins_only_when_asked_and_leaves_each_pin_out_of_its_own_tuning(monkeypatch):
    points = _walked() + _pins()
    assert "pins" not in fj.judge(points, _site(), fj.rooms(ROOMS))["own"]
    seen = []
    real = pt.tune

    def spy(site, pins, memo=None):
        seen.append(frozenset(v["sender"] for v in pins))
        return real(site, pins, memo)
    monkeypatch.setattr(pt, "tune", spy)
    res = fj.judge(points, _site(), fj.rooms(ROOMS), kinds=("default", "pins"))
    every = frozenset(f"tag{k}" for k in range(len(SPOTS)))
    assert every in seen                                           # the owner's spots far from every pin
    for k in range(len(SPOTS)):                                    # each pin, tested without itself
        assert any(f"tag{k}" not in s and s for s in seen)
    assert res["own"]["pins"]["loss"] < res["own"]["default"]["loss"]


def test_the_calibration_pages_test_scores_pins_without_the_pin_it_tests(monkeypatch):
    points = _walked() + _pins()
    site = _site()
    site.kind = "pins"
    seen = []
    real = pt.tune
    monkeypatch.setattr(pt, "tune", lambda s, pins, memo=None: seen.append({v["sender"] for v in pins}) or real(s, pins, memo))
    res = evaluate(points, room_at=fj.rooms(ROOMS), site=site)
    assert res["spatial"]["placed"] > 0 and any(len(s) == len(SPOTS) - 1 for s in seen)


# ── made again by itself, with learning on ────────────────────────────────────

@pytest.fixture
def house(monkeypatch):
    h = _house(_walked() + _pins())
    h.now, h.wall = 1000.0, 1.8e9
    monkeypatch.setattr(fr.time, "monotonic", lambda: h.now)
    monkeypatch.setattr(fr.time, "time", lambda: h.wall + h.now)
    # Each making here runs at once in the stand-in executor; the child process is tests/test_fabric_process.py's.
    monkeypatch.setattr(fr, "_make", fr._in_executor)

    async def _none(hass):
        return []
    monkeypatch.setattr(fr, "_readings", _none)
    from custom_components.padspan_ha import vacuum_import as vi
    h.counted = []
    monkeypatch.setattr(vi, "count_event_daily", lambda hass, w: h.counted.append(w))
    h.settings = type("S", (), {"data": {"adaptive_learning_enabled": True}})()
    h.hass.data[DOMAIN][DATA_SETTINGS] = h.settings
    h.kinds = []
    real = fj.judge
    monkeypatch.setattr(fj, "judge", lambda *a, **k: h.kinds.append(k.get("kinds")) or real(*a, **k))
    return h


async def test_with_learning_on_the_pins_are_judged_and_their_numbers_reach_positions(house, monkeypatch):
    # The test chooses "pins" (as it did on the owner's house): what positions read is the settings' numbers with each
    # tuned offset and slope, tuned on every pin.
    monkeypatch.setattr(fj, "choose", lambda res, current: ("pins", "better"))
    assert await _settle(house, fr.FIRST_S + 120) == 1
    r = house.cal.data["radio"]
    assert house.kinds[-1] == fj.KINDS and "+" in r["sig"] and r["kind"] == "pins" and "radio_model:pins" in house.counted
    tuned = pt.tune(_site(), _visits(house.cal.data["points"]))
    fits = house.cal.path_loss_by_source()
    assert r["house"] == -59.0 and r["visits"] == len(SPOTS) and r["level"] == {}
    assert fits["b"]["rssi_1m"] == round(-59.0 + tuned["b"][0], 1) and fits["b"]["n"] == tuned["b"][1]
    assert set(house.cal.data["model"]["path_loss"]) >= set(tuned)               # what the Calibration page shows


async def test_new_readings_at_the_pins_make_it_again_at_most_once_an_hour(house):
    await _settle(house, fr.FIRST_S + 120)
    made = house.cal.data["radio"]["made"]
    # The radio changed: the pins read 6dB lower, and they did not move.
    house.cal.data["points"] = [p for p in house.cal.data["points"] if not str(p["label"]).startswith("[auto]")] + _pins(shift=-6.0)
    house.cal._rf_changes += 1
    assert await _settle(house, 600) == 0                                   # within the hour: not yet
    house.now += fr.PIN_REMAKE_S
    assert await _settle(house) == 1 and house.cal.data["radio"]["made"] > made


async def test_with_learning_off_nothing_changes(house):
    house.settings.data["adaptive_learning_enabled"] = False
    await _settle(house, fr.FIRST_S + 120)
    assert house.kinds[-1] == fj.BASE_KINDS and "+" not in house.cal.data["radio"]["sig"]
    # The pins' readings change: nothing learns from them with learning off, so nothing is made again.
    house.cal.data["points"] = [p for p in house.cal.data["points"] if not str(p["label"]).startswith("[auto]")] + _pins(shift=-6.0)
    house.cal._rf_changes += 1
    assert await _settle(house, 600) == 0


async def test_a_house_on_pins_goes_back_when_learning_is_turned_off(house, monkeypatch):
    real = fj.choose
    monkeypatch.setattr(fj, "choose", lambda res, current: ("pins", "better"))
    await _settle(house, fr.FIRST_S + 120)
    assert house.cal.data["radio"]["kind"] == "pins"
    monkeypatch.setattr(fj, "choose", real)
    house.settings.data["adaptive_learning_enabled"] = False
    assert await _settle(house) == 1                                        # at once: no wait for the hour
    assert house.cal.data["radio"]["kind"] != "pins" and house.kinds[-1] == fj.BASE_KINDS


# ── the Model tab says so ─────────────────────────────────────────────────────

_WWW = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"


def test_the_model_tab_says_the_pinned_beacons_teach_it():
    """views/calibration.js _radioModelLine, run in node: the line for kind "pins", with the test's rooms when it chose
    it; the visits' line as before; nothing for the settings' numbers or too few spots."""
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    r = subprocess.run([node, str(Path(__file__).parent / "js" / "radio_model_line.mjs"), str(_WWW)],
                       capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert r.returncode == 0, r.stderr
    lines = json.loads(r.stdout.strip().splitlines()[-1])["lines"]
    assert lines["pins"] == ("Worked out from 26 pinned beacons: each receiver's numbers are set so that the pinned beacons "
                             "are placed as near their pins as they can be. PadSpan's own test chose it: 61 of 93 test spots "
                             "in the right room, 56 before. It is worked out again by itself as the pinned beacons' readings "
                             "change, at most once an hour.")
    assert lines["pins_one"].startswith("Worked out from 1 pinned beacon: ") and "test chose it" not in lines["pins_one"]
    assert lines["visits"].startswith("Worked out from 40 stays: ") and lines["visits"].endswith("a wall changes.")
    assert lines["default"] == "" and lines["too_few"] == ""
