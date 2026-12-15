# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""One name for a device on every screen (T0389).

A screen that holds a device's key and maybe a saved label shows the device's name
through device_name.js nameOfKey, which asks the panel's ctx.helpers.nameOf: the live
device's name, else the name PadSpan stores for the key (padspan_ha/object_names),
else a label that is not an address, else the key. The operator kept finding screens
that wrote `label || key` and so showed a MAC address beside a known name.

This test fails on a new `<name> || <key or address>` line in a panel file. A line
that only stores data, or names a thing that is not a Bluetooth device, is listed
below with its reason.
"""

from __future__ import annotations

import ast
import re
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
_WWW = _ROOT / "custom_components" / "padspan_ha" / "www" / "padspan-ha"
_ID = r"(?:[A-Za-z_][\w.?]*\.)?(?:key|address|addr|mac|bkKey|hideKey|tagAddr|canonical_id)"
# Also a chain that goes on after the key, such as `bk.label || bk.key || "B"`, which the Beacon Tune
# map used (T0389): the key still shows when no label is saved.
_FALLBACK = re.compile(r"(?:label|name|user_label)\s*\|\|\s*" + _ID + r"\b")
# A bare key or address put on screen as a text or a tooltip, as the Ignored devices list did.
_BARE = re.compile(r"(?:textContent|innerText|title)\s*=\s*\(?\s*" + _ID + r"\s*\)?\s*[;,]")

# file -> the exact stripped lines allowed, each with its reason.
_ALLOWED = {
    "views/bluetooth.js": {
        # deviceName's fallback is used only for a device with no address, so no address shows.
        "devLabel = deviceName(obj, a.name || addr);",
    },
    "views/traceback.js": {
        # The address on purpose, in a second line under the device's name.
        "addrSub.textContent = obj.address;",
    },
    "panel.js": {
        # Only while views/device_name.js has not loaded; deviceName gives the name after that.
        'const dName = DEVICE_NAME ? DEVICE_NAME.deviceName(d, t("Unknown")) : (d.best_name || d.user_label || d.name || d.address || t("Unknown"));',
    },
    "views/maps.js": {
        # A plan migration matches each beacon by its key or saved label; nothing shows it.
        'const newBk = _strip(m.beacons||[], b => b.key || "", b => b.label || b.key || "", mig.beacons, mig.beacon_keys);',
    },
    "views/calibration.js": {
        # Ignored devices: the key as the tooltip of a row whose text is the name.
        "if (nm.textContent !== key) nm.title = key;",
        # A new placement's saved label, and a calibration point's label, which Erase calibration points
        # matches. The screen shows both through _bkName.
        'label: pd.label || pd.key || "",',
        'label: entry.bk.label || entry.bk.key || "",',
        # The label a new draft placement stores; the screen shows it through _bkName.
        "const bkLabel = obj.user_label || obj.name || obj.key;",
        "const bkLabel = bkObj.user_label || bkObj.name || bkKey;",
    },
    "views/manage.js": {
        # Rows built for the alert list; the list shows each through nameOfKey.
        'allObjects.push({ address: addr, entity_id: addr, user_label: t.name || addr, name: t.name || addr, kind: "entity" });',
        'allObjects.push({ address: addr, user_label: cfg._label || addr, kind: "ble", _fromConfig: true });',
    },
    "views/tune_save_plan.js": {
        # A pure module: calibration.js _heldNamed passes each row's shown name as its label.
        '? `${h.label || h.key} is placed, not pinned (tick "Pin here: it never moves" on its row only if it never moves)`',
        ": `${h.label || h.key} ${_HELD_WHY[h.reason] || _HELD_WHY.phone} - not pinned`) +",
    },
}
# Wi-Fi access points: their name or their MAC, a separate kind of thing with no stored name.
# Furniture and people settings in the 3D house: their keys name no device.
_SKIP_FILES = {"views/wifi.js", "views/live_aboard_furnish.js", "views/live_aboard_people.js"}


def _files() -> list[Path]:
    return sorted([_WWW / "panel.js", *(_WWW / "views").glob("*.js")])


def test_no_screen_shows_a_label_or_key_fallback_for_a_device() -> None:
    bad = []
    for f in _files():
        rel = f.relative_to(_WWW).as_posix()
        if rel in _SKIP_FILES:
            continue
        allowed = _ALLOWED.get(rel, set())
        for n, line in enumerate(f.read_text(encoding="utf-8").splitlines(), 1):
            s = line.strip()
            if s.startswith("//") or s.startswith("*"):
                continue
            if (_FALLBACK.search(s) or _BARE.search(s)) and s not in allowed:
                bad.append(f"{rel}:{n}: {s[:140]}")
    assert not bad, "use device_name.js nameOfKey(ctx, key, label) for a device's name:\n" + "\n".join(bad)


def test_each_allowed_line_still_exists() -> None:
    """An allowed line that left its file is a stale entry here."""
    stale = []
    for rel, lines in _ALLOWED.items():
        text = {ln.strip() for ln in (_WWW / rel).read_text(encoding="utf-8").splitlines()}
        stale += [f"{rel}: {ln[:100]}" for ln in lines if ln not in text]
    assert not stale, stale


def test_the_panel_helper_and_the_server_command_exist() -> None:
    panel = (_WWW / "panel.js").read_text(encoding="utf-8")
    assert "nameOf: (key, label) => self._nameOf(key, label)," in panel
    assert 'this._callWS({ type: "padspan_ha/object_names", keys })' in panel
    dn = (_WWW / "views" / "device_name.js").read_text(encoding="utf-8")
    assert "export function nameOfKey(ctx, key, label = \"\")" in dn
    tree = ast.parse((_ROOT / "custom_components" / "padspan_ha" / "ws_objects.py").read_text(encoding="utf-8"))
    assert any(isinstance(n, ast.AsyncFunctionDef) and n.name == "ws_object_names" for n in ast.walk(tree))
    ws = (_ROOT / "custom_components" / "padspan_ha" / "websocket.py").read_text(encoding="utf-8")
    assert "async_register_command(hass, ws_object_names)" in ws
