# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""house3d_models.py: Sweet Home 3D furniture libraries (.sh3f) for Live Aboard (Projects T0389 A225).

The import reads a library's PluginFurnitureCatalog.properties, writes each piece's model, materials and pictures under
the models folder with a catalog.json, refuses a path that leaves the folder or a file type it does not serve, and
keeps to its size limits. A dry run writes nothing."""

from __future__ import annotations

import asyncio
import io
import json
import zipfile
from pathlib import Path
from types import SimpleNamespace

import pytest
import yaml

from custom_components.padspan_ha import house3d_models as HM

ROOT = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha"

CATALOG = """# A Sweet Home 3D furniture library
id=TestLib
name=Test library
id#1=test#fridge
name#1=Refrigerator
category#1=Kitchen
creator#1=Someone
license#1=CC-0
model#1=/fridge/fridge.obj
icon#1=/fridge/fridge.png
width#1=76.4
depth#1=65
height#1=167
modelRotation#1=1 0 0 0 0 1 0 -1 0
id#2=test#chair
name#2=Caf\\u00e9 chair, long \\
  name
category#2=Living room
license#2=CC-BY
model#2=/chair/chair.obj
width#2=45
depth#2=50
height#2=90
doorOrWindow#2=false
id#3=test#lost
name#3=No model in the archive
model#3=/lost/lost.obj
width#3=10
depth#3=10
height#3=10
id#4=test#evil
name#4=Escapes the folder
model#4=../evil.obj
width#4=10
depth#4=10
height#4=10
"""


def _sh3f(path: Path, extra: dict | None = None, catalog: str = CATALOG) -> Path:
    files = {"PluginFurnitureCatalog.properties": catalog.encode("latin-1"),
             "fridge/fridge.obj": b"mtllib fridge.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\nusemtl white\nf 1 2 3\n",
             "fridge/fridge.mtl": b"newmtl white\nKd 1 1 1\nmap_Kd door.jpg\n",
             "fridge/door.jpg": b"\xff\xd8\xff\xe0jpeg",
             "fridge/fridge.png": b"\x89PNG\r\n\x1a\nicon",
             "chair/chair.obj": b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
             "chair/readme.html": b"<p>a licence page</p>",
             "../evil.obj": b"v 0 0 0\n",
             "run.exe": b"MZ"}
    files.update(extra or {})
    with zipfile.ZipFile(path, "w") as z:
        for name, data in files.items():
            z.writestr(name, data)
    return path


def _run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


def test_a_properties_file_reads_as_java_writes_it() -> None:
    p = HM.parse_properties("# note\n! note\na=1\nb : two words\nc=one \\\n   more\nd=caf\\u00e9\ne\\:f=g\n")
    assert p == {"a": "1", "b": "two words", "c": "one more", "d": "café", "e:f": "g"}


@pytest.mark.parametrize("name,ok", [
    ("fridge/fridge.obj", True), ("Fridge/Door 1.JPG", True), ("a/b/c.mtl", True), ("tex.jpeg", True),
    ("../evil.obj", False), ("/abs/x.obj", False), ("C:/x.obj", False), ("a\\b.obj", False), ("a/../../b.png", False),
    ("run.exe", False), ("readme.html", False), ("PluginFurnitureCatalog.properties", False), ("dir/", False), ("", False),
])
def test_only_a_model_s_own_file_types_inside_the_folder_are_taken(name, ok) -> None:
    assert (HM.safe_member(name) is not None) is ok


def test_a_library_s_name_becomes_a_safe_folder_name() -> None:
    assert HM.library_id("BlendSwap-CC-0") == "BlendSwap-CC-0"
    assert HM.library_id("Scopia 1.9.3!") == "Scopia-1-9-3"
    with pytest.raises(HM.ModelError):
        HM.library_id("...")


def test_the_catalog_takes_each_piece_with_its_model_size_rotation_and_licence(tmp_path) -> None:
    info = HM.read_library(_sh3f(tmp_path / "t.sh3f"), "TestLib")
    items = {i["id"]: i for i in info["items"]}
    assert set(items) == {"test#fridge", "test#chair"}
    f = items["test#fridge"]
    assert f["key"] == "TestLib/1" and f["model"] == "fridge/fridge.obj" and f["icon"] == "fridge/fridge.png"
    assert (f["width_m"], f["depth_m"], f["height_m"]) == (0.764, 0.65, 1.67)
    assert f["rotation"] == [1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -1.0, 0.0]
    assert f["license"] == "CC-0" and f["creator"] == "Someone" and f["category"] == "Kitchen"
    c = items["test#chair"]
    assert c["name"] == "Café chair, long name" and c["rotation"] == [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0]
    assert c["icon"] is None and c["door_or_window"] is False
    assert info["left_out"] == {"test#lost": "its model is not in the archive", "test#evil": "its model path is refused"}
    assert sorted(info["files"]) == ["chair/chair.obj", "fridge/door.jpg", "fridge/fridge.mtl", "fridge/fridge.obj",
                                     "fridge/fridge.png"]
    assert info["refused"] == ["../evil.obj", "PluginFurnitureCatalog.properties", "chair/readme.html", "run.exe"]


def test_the_import_writes_the_files_and_the_catalog_and_a_second_import_replaces_them(tmp_path) -> None:
    models = tmp_path / "models"
    lib = _sh3f(tmp_path / "t.sh3f")
    report = HM.write_library(models, lib, "TestLib")
    assert report["pieces"] == 2 and report["files"] == 5
    assert (models / "TestLib" / "fridge" / "fridge.obj").read_bytes().startswith(b"mtllib")
    assert not (models / "evil.obj").exists() and not (models / "TestLib" / "run.exe").exists()
    cat = json.loads((models / "TestLib" / "catalog.json").read_text(encoding="utf-8"))
    assert cat["library"] == "TestLib" and len(cat["items"]) == 2 and cat["name"] == "Test library"
    (models / "TestLib" / "stale.obj").write_bytes(b"old")
    HM.write_library(models, _sh3f(tmp_path / "t2.sh3f", extra={"chair/chair.obj": b"v 9 9 9\n"}), "TestLib")
    assert not (models / "TestLib" / "stale.obj").exists()
    assert (models / "TestLib" / "chair" / "chair.obj").read_bytes() == b"v 9 9 9\n"
    assert [lib_["library"] for lib_ in HM.read_catalogs(models)] == ["TestLib"]


def test_a_file_or_a_library_over_its_limit_is_refused_before_any_write(tmp_path, monkeypatch) -> None:
    models = tmp_path / "models"
    monkeypatch.setattr(HM, "MAX_FILE_BYTES", 40)
    with pytest.raises(HM.ModelError, match="larger than"):
        HM.write_library(models, _sh3f(tmp_path / "t.sh3f", extra={"fridge/fridge.obj": b"v 0 0 0\n" * 10}), "TestLib")
    assert not models.exists()
    monkeypatch.setattr(HM, "MAX_FILE_BYTES", 10_000)
    monkeypatch.setattr(HM, "MAX_LIBRARY_BYTES", 50)
    with pytest.raises(HM.ModelError, match="library"):
        HM.write_library(models, _sh3f(tmp_path / "t.sh3f"), "TestLib")
    assert not models.exists()


def test_a_file_that_is_no_library_is_refused(tmp_path) -> None:
    bad = tmp_path / "x.sh3f"
    bad.write_bytes(b"not a zip")
    with pytest.raises(HM.ModelError, match="zip"):
        HM.read_library(bad, "X")
    with pytest.raises(HM.ModelError, match="PluginFurnitureCatalog"):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w") as z:
            z.writestr("a.obj", "v 0 0 0\n")
        (tmp_path / "y.sh3f").write_bytes(buf.getvalue())
        HM.read_library(tmp_path / "y.sh3f", "Y")


def _hass(tmp_path):
    async def _job(fn, *args):
        return fn(*args)
    reg: dict = {}
    hass = SimpleNamespace(config=SimpleNamespace(config_dir=str(tmp_path)), async_add_executor_job=_job,
                           services=SimpleNamespace(async_register=lambda d, n, fn, **kw: reg.__setitem__(n, (fn, kw))))
    return hass, reg


def test_the_action_imports_a_file_under_the_config_folder_and_runs_dry_by_default(tmp_path) -> None:
    hass, reg = _hass(tmp_path)
    (tmp_path / "padspan_ha" / "import").mkdir(parents=True)
    _sh3f(tmp_path / "padspan_ha" / "import" / "Test Lib.sh3f")
    HM.register_services(hass)
    fn, kw = reg["models_import"]
    call = SimpleNamespace(data={"file": "padspan_ha/import/Test Lib.sh3f", "dry_run": True}, context=SimpleNamespace(user_id=None))
    dry = _run(fn(call))
    assert dry["dry_run"] is True and dry["library"] == "Test-Lib" and dry["pieces"] == 2
    assert not (tmp_path / "padspan_ha" / "models").exists()
    call.data["dry_run"] = False
    done = _run(fn(call))
    assert done["dry_run"] is False and (tmp_path / "padspan_ha" / "models" / "Test-Lib" / "catalog.json").is_file()
    call.data.update(file="../outside.sh3f")
    with pytest.raises(Exception, match="no file of that name"):
        _run(fn(call))


def test_the_catalog_command_lists_each_library_with_the_files_url(tmp_path) -> None:
    HM.write_library(tmp_path / "padspan_ha" / "models", _sh3f(tmp_path / "t.sh3f"), "TestLib")
    out = HM.catalogs_reply(str(tmp_path))
    assert out["url"] == HM.MODELS_URL and [lib["library"] for lib in out["libraries"]] == ["TestLib"]
    assert out["libraries"][0]["items"][0]["key"] == "TestLib/1"


def test_the_3d_file_gets_the_entries_of_the_models_its_pieces_name(tmp_path) -> None:
    """house3d_get hands Live Aboard the catalog entry of each model a piece of kind model names, and nothing else:
    an unknown key, a piece of another kind and a library that is not there are left out."""
    HM.write_library(tmp_path / "padspan_ha" / "models", _sh3f(tmp_path / "t.sh3f"), "TestLib")
    data = {"pieces": {
        "fur_00000001": {"recipe": {"kind": "model", "params": {"model": "TestLib/1"}}},
        "fur_00000002": {"recipe": {"kind": "model", "params": {"model": "TestLib/9"}}},
        "fur_00000003": {"recipe": {"kind": "sofa", "params": {"model": "TestLib/2"}}},
        "fur_00000004": {"recipe": {"kind": "model", "params": {"model": "Gone/1"}}},
        "fur_00000005": {"recipe": {"kind": "model", "params": {"model": "../x/1"}}},
    }}
    out = HM.models_for(str(tmp_path), data)
    assert out["url"] == HM.MODELS_URL and set(out["items"]) == {"TestLib/1"}
    it = out["items"]["TestLib/1"]
    assert it["model"] == "fridge/fridge.obj" and it["width_m"] == 0.764 and len(it["rotation"]) == 9
    assert it["license"] == "CC-0" and "icon" not in it
    assert HM.models_for(str(tmp_path), {"pieces": {}}) == {"url": HM.MODELS_URL, "items": {}}
    assert HM.models_for(str(tmp_path), None)["items"] == {}


def test_the_action_is_described_in_services_yaml() -> None:
    services = yaml.safe_load((ROOT / "services.yaml").read_text(encoding="utf-8"))
    assert set(services["models_import"]["fields"]) == {"file", "library", "dry_run"}
    assert services["models_import"]["fields"]["dry_run"]["default"] is True
