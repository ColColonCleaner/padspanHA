# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""The test run's log (tests/run_log.py, Projects T0389): a line for each test with its result and time, a heartbeat
while nothing is written, and the longest test files first. Each piece runs here in this process."""

from __future__ import annotations

from types import SimpleNamespace

from tests import run_log as rl


def _rep(nodeid, when, outcome="passed", duration=0.1, **extra):
    return SimpleNamespace(nodeid=nodeid, when=when, duration=duration, passed=outcome == "passed",
                           failed=outcome == "failed", skipped=outcome == "skipped", **extra)


def _log():
    lines, clock = [], [100.0]
    return rl.RunLog(lines.append, clock=lambda: clock[0]), lines, clock


def test_each_test_gets_one_line_with_its_result_and_its_whole_time():
    log, lines, _clock = _log()
    log.start("tests/test_a.py::t1")
    for when, d in (("setup", 0.25), ("call", 1.5), ("teardown", 0.25)):
        log.report(_rep("tests/test_a.py::t1", when, duration=d))
    assert lines == ["PASSED      2.00s  tests/test_a.py::t1"]
    assert log.running == {} and log.file_seconds == {"tests/test_a.py": 2.0}


def test_the_result_words():
    def out(*reps):
        return rl.outcome_of(list(reps))
    n = "t"
    assert out(_rep(n, "setup"), _rep(n, "call", "failed"), _rep(n, "teardown")) == "FAILED"
    assert out(_rep(n, "setup", "failed"), _rep(n, "teardown")) == "ERROR"
    assert out(_rep(n, "setup", "skipped"), _rep(n, "teardown")) == "SKIPPED"
    assert out(_rep(n, "setup"), _rep(n, "call"), _rep(n, "teardown", "failed")) == "ERROR"
    assert out(_rep(n, "setup"), _rep(n, "call", "skipped", wasxfail=""), _rep(n, "teardown")) == "XFAIL"
    assert out(_rep(n, "setup"), _rep(n, "call", "passed", wasxfail=""), _rep(n, "teardown")) == "XPASS"


def test_the_heartbeat_names_the_tests_still_running_after_a_quiet_spell():
    log, lines, clock = _log()
    assert log.beat() is None
    clock[0] += rl.HEARTBEAT_S
    assert log.beat().startswith("WAITING 5s")
    for i, t0 in enumerate((101.0, 103.0, 104.0, 104.5)):
        clock[0] = t0
        log.start(f"tests/test_b.py::t{i}")
    clock[0] = 112.0
    line = log.beat()
    assert line == "RUNNING 4 test(s): tests/test_b.py::t0 11s, tests/test_b.py::t1 9s, tests/test_b.py::t2 8s and 1 more"
    assert lines[-1] == line and log.beat() is None          # a line just written resets the quiet spell


def test_the_longest_files_come_first_and_the_rest_keep_their_order():
    items = [SimpleNamespace(nodeid=n) for n in ("tests/a.py::x", "tests/b.py::x", "tests/b.py::y", "tests/c.py::x",
                                                  "tests/new.py::x")]
    got = [it.nodeid for it in rl.ordered(items, {"tests/a.py": 1.0, "tests/b.py": 30.0, "tests/c.py": 5.0})]
    assert got == ["tests/b.py::x", "tests/b.py::y", "tests/c.py::x", "tests/a.py::x", "tests/new.py::x"]


def test_a_run_s_times_replace_the_ones_of_the_files_it_ran(tmp_path):
    log, _lines, _clock = _log()
    for when in ("setup", "call", "teardown"):
        log.report(_rep("tests/test_a.py::t1", when, duration=1.0))
    assert log.merged_durations({"tests/test_a.py": 9.0, "tests/test_z.py": 4.0}) == {
        "tests/test_a.py": 3.0, "tests/test_z.py": 4.0}
    (tmp_path / rl.DURATIONS_FILE).write_text('{"tests/test_a.py": 2.5}', encoding="utf-8")
    assert rl.load_durations(tmp_path) == {"tests/test_a.py": 2.5}
    (tmp_path / rl.DURATIONS_FILE).write_text("not json", encoding="utf-8")
    assert rl.load_durations(tmp_path) == {}


def test_pytest_prints_no_letter_and_no_percentage_but_keeps_the_count():
    gen = rl.pytest_report_teststatus(report=None, config=SimpleNamespace())
    next(gen)
    try:
        gen.send(("passed", ".", "PASSED"))
    except StopIteration as stop:
        assert stop.value == ("passed", "", "")
    worker = rl.pytest_report_teststatus(report=None, config=SimpleNamespace(workerinput={}))
    next(worker)
    try:
        worker.send(("failed", "F", "FAILED"))
    except StopIteration as stop:
        assert stop.value == ("failed", "F", "FAILED")      # a worker's own status goes to the main process as it was
