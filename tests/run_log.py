# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The test run's log: one line for each test as it ends, with its result and its time, a line every HEARTBEAT_S
while a test still runs or nothing has started, and the longest test files first. tests/conftest.py loads the hooks,
so every run of this suite has them: GitHub's workflow, a plain `pytest`, and any wrapper (Projects T0389).

The owner, 2026-12-17: "It should not be possible for a test suite to run for more than a few seconds without writing
something to the log file. ... Every individual test should have its own timing output along with the test result. I
dislike the pattern you've been posting where test suites claim 99% completion but then take minutes more. All the
longer-running suites should be ran first, not last, when doing a full test run."

Under pytest-xdist the main process gets each worker's pytest_runtest_logstart and pytest_runtest_logreport
(xdist dsession.py), so it writes the lines; a worker (config.workerinput) writes none. pytest's own per-test letters
and its percentage are turned off through pytest_report_teststatus, whose documentation allows an empty letter and
word; the counts and the failure summary at the end stay. A run's per-file times go to DURATIONS_FILE at the
repository root (git ignores it), and the next run's collection puts the files with the most time first.
"""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path
from typing import Any

import pytest

DURATIONS_FILE = ".test-durations.json"
HEARTBEAT_S = 5.0


def is_worker(config: Any) -> bool:
    return hasattr(config, "workerinput")


def file_of(nodeid: str) -> str:
    return nodeid.split("::", 1)[0]


def outcome_of(reports: list[Any]) -> str:
    """A test's result from its setup, call and teardown reports: PASSED, FAILED, ERROR, SKIPPED, XFAIL or XPASS."""
    by = {r.when: r for r in reports}
    setup, call, teardown = by.get("setup"), by.get("call"), by.get("teardown")
    if setup is not None and setup.failed:
        return "ERROR"
    if setup is not None and setup.skipped:
        return "XFAIL" if hasattr(setup, "wasxfail") else "SKIPPED"
    if call is not None:
        if hasattr(call, "wasxfail"):
            return "XPASS" if call.passed else "XFAIL"
        if call.failed:
            return "FAILED"
        if call.skipped:
            return "SKIPPED"
    if teardown is not None and teardown.failed:
        return "ERROR"
    return "PASSED"


def line_for(outcome: str, seconds: float, nodeid: str) -> str:
    return f"{outcome:<8}{seconds:8.2f}s  {nodeid}"


def ordered(items: list[Any], durations: dict[str, float]) -> list[Any]:
    """The items with the test files of most recorded time first; a file's own order, and the order of files with
    no record, stay as collected."""
    rank = {f: -float(s) for f, s in durations.items() if isinstance(s, (int, float))}
    return sorted(items, key=lambda it: rank.get(file_of(it.nodeid), 0.0))


def load_durations(root: Path) -> dict[str, float]:
    try:
        data = json.loads((root / DURATIONS_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


class RunLog:
    """The main process's log of the run. write is the only way out, under one lock, for the heartbeat thread too."""

    def __init__(self, write, clock=time.monotonic) -> None:
        self._write, self._clock = write, clock
        self.lock = threading.Lock()
        self.started_at = clock()
        self.last_line = self.started_at
        self.running: dict[str, float] = {}
        self.reports: dict[str, list[Any]] = {}
        self.file_seconds: dict[str, float] = {}

    def write(self, line: str) -> None:
        with self.lock:
            self._write(line)
            self.last_line = self._clock()

    def start(self, nodeid: str) -> None:
        with self.lock:
            self.running[nodeid] = self._clock()

    def report(self, rep: Any) -> None:
        self.reports.setdefault(rep.nodeid, []).append(rep)
        if rep.when != "teardown":
            return
        reps = self.reports.pop(rep.nodeid)
        seconds = sum(float(r.duration or 0.0) for r in reps)
        with self.lock:
            self.running.pop(rep.nodeid, None)
        f = file_of(rep.nodeid)
        self.file_seconds[f] = self.file_seconds.get(f, 0.0) + seconds
        self.write(line_for(outcome_of(reps), seconds, rep.nodeid))

    def beat(self) -> str | None:
        """The heartbeat's line when nothing was written for HEARTBEAT_S: the tests still running and how long each
        has run, the longest three first, or the wait for the first test."""
        now = self._clock()
        with self.lock:
            if now - self.last_line < HEARTBEAT_S:
                return None
            running = sorted(self.running.items(), key=lambda kv: kv[1])
        if running:
            shown = ", ".join(f"{nid} {now - t:.0f}s" for nid, t in running[:3])
            more = f" and {len(running) - 3} more" if len(running) > 3 else ""
            line = f"RUNNING {len(running)} test(s): {shown}{more}"
        else:
            line = f"WAITING {now - self.started_at:.0f}s since the start, for collection or the next test"
        self.write(line)
        return line

    def merged_durations(self, old: dict[str, float]) -> dict[str, float]:
        out = dict(old)
        out.update({f: round(s, 2) for f, s in self.file_seconds.items()})
        return out


_LOG: RunLog | None = None
_STOP = threading.Event()


def _heartbeat() -> None:
    while not _STOP.wait(1.0):
        if _LOG is not None:
            _LOG.beat()


def pytest_configure(config: pytest.Config) -> None:
    global _LOG
    if is_worker(config) or _LOG is not None:
        return
    tr = config.pluginmanager.get_plugin("terminalreporter")

    def _out(line: str) -> None:
        if tr is not None:
            tr.write_line(line)
            tr.flush()
        else:
            print(line, flush=True)

    _LOG = RunLog(_out)
    _STOP.clear()
    threading.Thread(target=_heartbeat, name="run_log heartbeat", daemon=True).start()


def pytest_collection_modifyitems(session: pytest.Session, config: pytest.Config, items: list[pytest.Item]) -> None:
    items[:] = ordered(items, load_durations(config.rootpath))


def pytest_runtest_logstart(nodeid: str, location: Any) -> None:
    if _LOG is not None:
        _LOG.start(nodeid)


def pytest_runtest_logreport(report: pytest.TestReport) -> None:
    if _LOG is not None:
        _LOG.report(report)


@pytest.hookimpl(wrapper=True)
def pytest_report_teststatus(report: Any, config: pytest.Config):
    res = yield
    if res is None or is_worker(config):
        return res
    # The category keeps the counts; no letter and no word, so pytest prints no dots and no percentage.
    return (res[0], "", "")


def pytest_sessionfinish(session: pytest.Session, exitstatus: Any) -> None:
    global _LOG
    if _LOG is None or is_worker(session.config):
        return
    _STOP.set()
    try:
        path = session.config.rootpath / DURATIONS_FILE
        path.write_text(json.dumps(_LOG.merged_durations(load_durations(session.config.rootpath)), indent=1,
                                   sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    except OSError:
        pass
    _LOG = None
