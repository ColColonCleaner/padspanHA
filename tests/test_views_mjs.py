# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""tests/views_mjs.py: the copy that node runs rewrites every sibling import, and brings the shared modules (T0389)."""

from __future__ import annotations

import shutil
import subprocess

import pytest

from tests.views_mjs import ALWAYS, as_mjs, copy_views


def test_each_sibling_import_points_at_its_copy() -> None:
    src = ("const { t } = await import(`./i18n.js${new URL(import.meta.url).search}`);\n"
           "const D = await import(`./door_types.js${new URL(import.meta.url).search}`).catch(() => null);\n"
           "const V = await import(`../vendor/three/three.module.min.js${new URL(import.meta.url).search}`);\n")
    out = as_mjs(src)
    assert "`./i18n.mjs`" in out and "`./door_types.mjs`).catch(() => null)" in out
    assert "../vendor/three/three.module.min.js${new URL(import.meta.url).search}" in out, "only a sibling in views/"


def test_the_copy_runs_in_node_with_its_required_shared_module(tmp_path) -> None:
    node = shutil.which("node")
    if node is None:
        pytest.skip("node is not installed")
    copy_views(tmp_path, ["iso_lights", "light_codes", "room_color", "wall_geom"])
    assert all((tmp_path / f"{name}.mjs").is_file() for name in ALWAYS)
    (tmp_path / "run.mjs").write_text("const M = await import('./iso_lights.mjs');\n"
                                       "console.log(typeof M.buildIsoSVG);\n", encoding="utf-8")
    res = subprocess.run([node, str(tmp_path / "run.mjs")], capture_output=True, text=True, encoding="utf-8", timeout=60)
    assert res.returncode == 0, res.stderr[-2000:]
    assert res.stdout.strip() == "function"
