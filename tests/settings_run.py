# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Run padspan_ha/settings_set (ws_settings.ws_settings_set) on a stand-in house and say what it saved, refused and
answered. For the tests that held a settings rule as lines of ws_settings.py before (T0389)."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any


def settings_set(fields: dict[str, Any], stored: dict[str, Any] | None = None, *, admin: bool = True) -> dict[str, Any]:
    """{"saved": the keys async_set took (None when it never ran), "error": (code, message) or None,
    "result": the reply or None}."""
    from custom_components.padspan_ha import ws_settings as WS
    from custom_components.padspan_ha.const import DATA_SETTINGS, DOMAIN
    from custom_components.padspan_ha.settings_store import DEFAULT_SETTINGS
    out: dict[str, Any] = {"saved": None, "error": None, "result": None}

    async def _set(**kw):
        out["saved"] = dict(kw)
        st.data = {**st.data, **kw}
        return st.data
    st = SimpleNamespace(data={**DEFAULT_SETTINGS, **(stored or {})}, async_set=_set)
    conn = SimpleNamespace(user=SimpleNamespace(is_admin=admin),
                           send_error=lambda i, code, msg, *a, **k: out.update(error=(code, msg)),
                           send_result=lambda i, r=None: out.update(result=r))
    asyncio.run(WS.ws_settings_set(SimpleNamespace(data={DOMAIN: {DATA_SETTINGS: st}}), conn,
                                   {"id": 1, "type": "padspan_ha/settings_set", **fields}))
    return out
