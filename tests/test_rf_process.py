# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The random forest trains in a child process (rf_process.py, rf_worker.py), so that its pure-Python training holds
no lock in Home Assistant.

On the house's NAS, an executor training on 1,395 points stopped Home Assistant from answering for about 3 minutes,
about every 20 minutes (Projects T0395 A055, T0389). The event loop gives up the global interpreter lock at each I/O
call, and with a CPU-bound thread beside it each such call could wait out the thread's switch interval. The loop
here gives the lock up the same way, with time.sleep(0), and counts how often it gets it back."""

from __future__ import annotations

import asyncio
import inspect
import logging
import math
import random
import threading
import time
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from custom_components.padspan_ha import rf_process as RP
from custom_components.padspan_ha.calibration_store import CalibrationStore, train_in_executor
from custom_components.padspan_ha.random_forest import RandomForestLocator

_SCANNERS = {f"sc_{i}": (float(i % 4) * 4.0, float(i // 4) * 4.0) for i in range(8)}


def _points(n: int, seed: int = 1) -> list[dict]:
    rng = random.Random(seed)
    out = []
    for i in range(n):
        x, y = rng.uniform(0, 12), rng.uniform(0, 4)
        reads = [{"source": s, "mean_rssi": -50.0 - 22.0 * math.log10(1.0 + math.hypot(x - sx, y - sy)) + rng.gauss(0, 2)}
                 for s, (sx, sy) in _SCANNERS.items() if rng.random() < 0.85]
        out.append({"x_m": x, "y_m": y, "room": f"r{int(x // 4)}", "floor_id": "main", "map_id": "m",
                    "scanner_readings": reads})
    return out


_QUERIES = [{s: -60.0 - 3 * k for k, s in enumerate(list(_SCANNERS)[j:j + 5])} for j in range(4)]


def _same(a: RandomForestLocator, b: RandomForestLocator) -> bool:
    return all(a.predict(q) == b.predict(q) for q in _QUERIES)


class _Hass:
    """The executor, as Home Assistant's: a thread of the running loop's pool."""

    async def async_add_executor_job(self, fn, *args):
        return await asyncio.get_running_loop().run_in_executor(None, fn, *args)


def test_a_forest_comes_back_from_its_plain_data_the_same() -> None:
    pts = _points(120)
    rf = RandomForestLocator()
    rf.train(pts, frozenset({"sc_7"}))
    back = RandomForestLocator.from_dict(rf.to_dict(), pts)
    assert back.is_trained and back._sources == rf._sources and "sc_7" not in back._sources
    assert _same(rf, back)


async def test_the_child_process_trains_the_same_forest() -> None:
    pts = _points(150)
    here = RandomForestLocator()
    here.train(pts, frozenset())
    there = await RP.train_in_process(_Hass(), pts, frozenset())
    assert there.is_trained and _same(here, there)


def _loop_turns(seconds: float) -> int:
    """How often a thread that gives the interpreter lock up at each step, as the event loop does at each I/O call,
    gets it back within `seconds`."""
    n, end = 0, time.perf_counter() + seconds
    while time.perf_counter() < end:
        time.sleep(0)
        n += 1
    return n


async def test_the_loop_keeps_its_pace_while_the_child_trains() -> None:
    pts = _points(900)
    base = _loop_turns(0.3)
    task = asyncio.ensure_future(RP.train_in_process(_Hass(), pts, frozenset()))
    await asyncio.sleep(0.4)                     # the child has started and trains
    during_process = _loop_turns(0.3)
    rf = await task
    assert rf.is_trained
    # The control: the same training in a thread of this process.
    busy = threading.Thread(target=RandomForestLocator().train, args=(pts, frozenset()))
    busy.start()
    time.sleep(0.1)
    during_thread = _loop_turns(0.3)
    busy.join()
    print(f"loop turns in 0.3 s: {base} alone, {during_process} beside the child, {during_thread} beside a thread")
    # The stall's mechanism, measured: a training thread takes most of the loop's turns.
    assert during_thread < 0.3 * base, (base, during_thread)
    # The child takes none of them: what it costs the loop is a CPU core, which a parallel test run also shares, so
    # the bound is against the thread case and loose against the base.
    assert during_process > 4 * during_thread and during_process > 0.2 * base, (base, during_process, during_thread)


async def test_the_store_trains_through_the_child_process() -> None:
    pts = _points(80)
    store = CalibrationStore.__new__(CalibrationStore)
    store.hass = _Hass()
    store.data = {"points": pts, "model": {}, "settings": {}}
    store._rf = RandomForestLocator()
    store._rf_changes, store._rf_trained_at, store._rf_running = 1, 0, 0
    store._model = None
    store.excluded_sources = lambda: frozenset()
    assert CalibrationStore._rf_trainer is RP.train_in_process
    await store._async_train_rf()
    here = RandomForestLocator()
    here.train(pts, frozenset())
    assert store._rf.is_trained and _same(store._rf, here) and not store.rf_stale


async def test_a_training_that_cannot_start_keeps_the_old_forest_and_says_so(caplog) -> None:
    pts = _points(40)
    old = RandomForestLocator()
    old.train(pts, frozenset())
    store = CalibrationStore.__new__(CalibrationStore)
    store.hass = _Hass()
    store.data = {"points": pts + _points(5, seed=9), "model": {}, "settings": {}}
    store._rf = old
    store._rf_changes, store._rf_trained_at, store._rf_running = 2, 1, 0
    store._model = None
    store.excluded_sources = lambda: frozenset()

    async def no_python(hass, points, excluded):
        return await RP.train_in_process(hass, points, excluded, python="/no/such/python")
    store._rf_trainer = no_python
    with caplog.at_level(logging.WARNING):
        await store._async_train_rf()
    assert store._rf is old and store.rf_stale and store._rf_running == 0
    assert "did not train" in caplog.text and "could not start" in caplog.text


async def test_a_child_that_fails_is_a_training_that_failed() -> None:
    with pytest.raises(RP.TrainingFailed):
        await RP.train_in_process(_Hass(), [{"x_m": "not a number", "y_m": 0, "scanner_readings": [{"source": "a", "mean_rssi": -60}]}] * 5,
                                  frozenset())


def test_the_scheduling_tests_still_have_the_executor_trainer() -> None:
    # tests/test_rf_background.py counts trainings through its executor with this one.
    assert inspect.iscoroutinefunction(train_in_executor) and RP.WORKER.is_file()
