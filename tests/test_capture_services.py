# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""padspan_ha.capture_start, capture_stop and capture_mark (T0389).

The owner, after a session could not press the panel's Record: "This sounds like padspan needs actions that can be
called from HA." The actions do what the panel's websocket commands do, through one start function
(ws_capture.async_start_capture), refuse a user who is not an admin as the websocket does, and let an automation (no
user) call them."""

from __future__ import annotations

import asyncio
from pathlib import Path
from types import SimpleNamespace

import pytest
import voluptuous as vol
import yaml

from custom_components.padspan_ha import ws_capture as W
from custom_components.padspan_ha.const import DATA_CAPTURE, DATA_SETTINGS, DOMAIN

ROOT = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha"


def _run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


class _Cap:
    def __init__(self):
        self.recording = False
        self.marks = []
        self.started = None

    def start_session(self, hdr, **kw):
        self.recording = True
        self.started = kw
        return "s1"

    def status(self):
        return {"ends_ts": 123}

    def mark_ground_truth(self, room, keys=None, x_m=None, y_m=None):
        self.marks.append((room, keys, x_m, y_m))

    async def async_flush(self):
        return None

    async def async_stop(self, why):
        self.recording = False
        return {"id": "s1", "frames": 7, "bytes": 99, "stop_reason": why}


def _hass(enabled=True, users=None):
    users = users or {}

    async def _get_user(uid):
        return users.get(uid)

    hass = SimpleNamespace(
        data={DOMAIN: {DATA_CAPTURE: _Cap(),
                       DATA_SETTINGS: SimpleNamespace(data={"rssi_capture_enabled": enabled}),
                       "presence_coordinator": SimpleNamespace(data={}, update_interval=None, _scanner_positions={})}},
        auth=SimpleNamespace(async_get_user=_get_user))
    registered = {}
    hass.services = SimpleNamespace(async_register=lambda d, name, fn, **kw: registered.__setitem__(name, (fn, kw)))
    return hass, registered


@pytest.fixture(autouse=True)
def _no_header(monkeypatch):
    # The header reads the whole live install; the actions' own logic is what is tested here.
    import custom_components.padspan_ha.capture_store as CS
    monkeypatch.setattr(CS, "build_header", lambda *a, **k: {"v": 1}, raising=False)
    monkeypatch.setattr(W, "_bump", lambda *a, **k: None)
    monkeypatch.setattr(W, "_get_settings", lambda hass: hass.data[DOMAIN][DATA_SETTINGS].data)


def _call(data=None, user_id=None):
    return SimpleNamespace(data=data or {}, context=SimpleNamespace(user_id=user_id))


def test_the_three_actions_are_registered_with_a_response() -> None:
    hass, reg = _hass()
    W.register_services(hass)
    assert set(reg) == {"capture_start", "capture_stop", "capture_mark"}
    assert all("supports_response" in kw for _fn, kw in reg.values())


def test_start_stop_and_mark_from_an_automation() -> None:
    hass, reg = _hass()
    W.register_services(hass)
    data = vol.Schema(W.CAPTURE_START_FIELDS)({"label": "evening"})
    res = _run(reg["capture_start"][0](_call(data)))
    cap = hass.data[DOMAIN][DATA_CAPTURE]
    assert res["ok"] and res["session_id"] == "s1" and res["minutes"] == 60 and cap.started["minutes"] == 60
    mark = vol.Schema(W.CAPTURE_MARK_FIELDS)({"room": "Kitchen", "x_m": "1.5", "keys": "ble:AA"})
    assert _run(reg["capture_mark"][0](_call(mark))) == {"ok": True, "room": "Kitchen"}
    assert cap.marks == [("Kitchen", ["ble:AA"], 1.5, None)]
    assert _run(reg["capture_stop"][0](_call()))["frames"] == 7
    assert _run(reg["capture_stop"][0](_call())) == {"ok": False, "error": "Not recording"}


def test_refusals_say_why() -> None:
    from homeassistant.exceptions import HomeAssistantError
    hass, reg = _hass(enabled=False)
    W.register_services(hass)
    with pytest.raises(HomeAssistantError, match="Settings"):
        _run(reg["capture_start"][0](_call({"minutes": 5})))
    with pytest.raises(HomeAssistantError, match="No capture session"):
        _run(reg["capture_mark"][0](_call({"room": "Kitchen"})))


def test_only_an_admin_user_may_call_them() -> None:
    from homeassistant.exceptions import Unauthorized
    hass, reg = _hass(users={"u1": SimpleNamespace(is_admin=False), "a1": SimpleNamespace(is_admin=True)})
    W.register_services(hass)
    with pytest.raises(Unauthorized):
        _run(reg["capture_start"][0](_call({"minutes": 5}, user_id="u1")))
    assert _run(reg["capture_start"][0](_call({"minutes": 5}, user_id="a1")))["ok"]


def test_declared_and_registered() -> None:
    y = yaml.safe_load((ROOT / "services.yaml").read_text(encoding="utf-8"))
    assert set(y["capture_start"]["fields"]) == {"minutes", "label", "include_calibration"}
    assert set(y["capture_mark"]["fields"]) == {"room", "x_m", "y_m", "keys"}
    assert "capture_stop" in y
    assert "from .ws_capture import register_services" in (ROOT / "__init__.py").read_text(encoding="utf-8")
