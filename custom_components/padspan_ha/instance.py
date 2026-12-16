# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
# See LICENSE file or https://www.gnu.org/licenses/gpl-3.0.html
"""The PadSpan device: one Home Assistant device for the instance itself (T0389).

Home Assistant showed the integration and the receivers' devices, and PadSpan's own entities (Vacation Mode, Guest
home) sat loose under the integration. This device holds them, PadSpan's system sensors, and a button for each
action a person may want by hand: restart PadSpan, and start or stop an RSSI capture. Each button's action exists as
a Home Assistant action too (padspan_ha.restart, capture_start, capture_stop).
"""

from __future__ import annotations

import statistics
from typing import Any

from .const import DATA_CALIBRATION, DOMAIN, VERSION

INSTANCE_SUFFIX = "_instance"


def instance_device_info(entry: Any) -> dict[str, Any]:
    """The PadSpan device's device info: a service, not a physical device; its page is PadSpan's panel."""
    info: dict[str, Any] = {
        "identifiers": {(DOMAIN, f"{entry.entry_id}{INSTANCE_SUFFIX}")},
        "name": "PadSpan",
        "manufacturer": "PadSpan",
        "model": "PadSpan HA",
        "sw_version": VERSION,
        # A page inside Home Assistant takes the homeassistant:// form. The device registry refuses a bare path
        # ("invalid configuration_url"), and every entity on the device then fails to be added.
        "configuration_url": "homeassistant://padspan-ha",
    }
    try:
        from homeassistant.helpers.device_registry import DeviceEntryType  # noqa: PLC0415
        info["entry_type"] = DeviceEntryType.SERVICE
    except ImportError:
        pass
    return info


def _coordinator(hass: Any) -> Any:
    return (hass.data.get(DOMAIN) or {}).get("presence_coordinator")


# ── What each sensor reads ────────────────────────────────────────────────────
# Each returns (value, attributes); a value of None makes the sensor unknown.

def calibration_points(hass: Any) -> tuple[Any, dict[str, Any]]:
    from .calibration_store import is_beacon_auto_point  # noqa: PLC0415
    cal = (hass.data.get(DOMAIN) or {}).get(DATA_CALIBRATION)
    if not cal:
        return None, {}
    pts = list(((getattr(cal, "data", None) or {}).get("points")) or [])
    auto = sum(1 for p in pts if isinstance(p, dict) and is_beacon_auto_point(p.get("label")))
    return len(pts), {"taken_by_hand": len(pts) - auto, "automatic": auto}


def _heldout_in_use(hass: Any) -> tuple[dict[str, Any] | None, str, dict[str, Any]]:
    """The held-out score of the method that places devices now: the spatial solve, or the match when the held-out
    test prefers it (presence_coordinator._prefer_knn_now)."""
    co = _coordinator(hass)
    res = getattr(co, "_heldout", None) if co else None
    if not res:
        return None, "", {}
    method = "knn" if co._prefer_knn_now() else "spatial"   # _prefer_knn_now counts its own errors and answers False
    summary = res.get(method) or (res.get("knn") if method == "spatial" else None)
    return summary, method, res


def positioning_error(hass: Any) -> tuple[Any, dict[str, Any]]:
    summary, method, res = _heldout_in_use(hass)
    if not summary:
        return None, {}
    return summary.get("median_error_m"), {
        "method": method, "spots": summary.get("spots"), "rooms_right_pc": summary.get("rooms_right_pc"),
        "knn": res.get("knn"), "spatial": res.get("spatial"), "untestable_rooms": res.get("untestable_rooms")}


def positioning_rooms_right(hass: Any) -> tuple[Any, dict[str, Any]]:
    summary, method, _res = _heldout_in_use(hass)
    if not summary:
        return None, {}
    return summary.get("rooms_right_pc"), {"method": method, "room_spots": summary.get("room_spots")}


def pinned_drift(hass: Any) -> tuple[Any, dict[str, Any]]:
    """The median distance of the pinned devices' live positions from their pins (anchor_drift_m)."""
    co = _coordinator(hass)
    data = getattr(co, "data", None) if co else None
    if not data:
        return None, {}
    drifts = {k: float(v["anchor_drift_m"]) for k, v in data.items()
              if isinstance(v, dict) and v.get("_pinned") and v.get("anchor_drift_m") is not None}
    if not drifts:
        return None, {"pinned": 0}
    worst = sorted(drifts.items(), key=lambda kv: -kv[1])[:5]
    # 0.1 m steps: a finer value changes at nearly every poll and only adds recorder rows.
    return round(statistics.median(drifts.values()), 1), {
        "pinned": len(drifts), "over_2m": sum(1 for d in drifts.values() if d > 2.0),
        "worst": [{"key": k, "drift_m": round(d, 1)} for k, d in worst]}


def receivers_placed(hass: Any) -> tuple[Any, dict[str, Any]]:
    co = _coordinator(hass)
    pos = getattr(co, "_scanner_positions", None) if co else None
    if pos is None:
        return None, {}
    return len(pos), {}


# key, name, reader, unit, icon, device class
INSTANCE_SENSORS: tuple[tuple[str, str, Any, str | None, str, str | None], ...] = (
    ("calibration_points", "Calibration points", calibration_points, None, "mdi:map-marker-multiple", None),
    ("positioning_error", "Positioning typical error", positioning_error, "m", "mdi:target", "distance"),
    ("positioning_rooms_right", "Positioning rooms right", positioning_rooms_right, "%", "mdi:floor-plan", None),
    ("pinned_drift", "Pinned devices drift", pinned_drift, "m", "mdi:pin-outline", "distance"),
    ("receivers_placed", "Receivers placed", receivers_placed, None, "mdi:access-point", None),
)


def capture_recording(hass: Any) -> bool:
    from .const import DATA_CAPTURE  # noqa: PLC0415
    cap = (hass.data.get(DOMAIN) or {}).get(DATA_CAPTURE)
    return bool(cap and cap.recording)


async def async_restart(hass: Any, entry_id: str | None = None) -> str:
    """Reload PadSpan's config entry: the integration starts again, without a Home Assistant restart. Returns the
    entry id. The reload runs after the caller returns, so a button press or an action is answered first."""
    entries = [e for e in hass.config_entries.async_entries(DOMAIN) if not entry_id or e.entry_id == entry_id]
    if not entries:
        from homeassistant.exceptions import HomeAssistantError  # noqa: PLC0415
        raise HomeAssistantError("PadSpan is not set up")
    eid = entries[0].entry_id
    schedule = getattr(hass.config_entries, "async_schedule_reload", None)
    if schedule:
        schedule(eid)
    else:
        hass.async_create_task(hass.config_entries.async_reload(eid))
    return eid
