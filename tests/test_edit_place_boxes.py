# PadSpan HA — BLE Room-Presence Tracking for Home Assistant
# Copyright (C) 2026 Garry Broeckling
# Licensed under the GNU General Public License v3.0
"""Live Aboard's Edit: a placed device's place, turn and size by number (Projects T0389).

The sheet of a selected light, sensor or lock gets boxes for its place (x and y in metres), its turn (degrees) and its
width and length (cm), beside Height and Move it. Each is saved at once through the host's `moves` (maps.js _laMovePut),
which sends the placement record to padspan_ha/fabric_light_position_set with the one value over it and the height left
alone.
"""

from __future__ import annotations

from pathlib import Path

_WWW = Path(__file__).resolve().parents[1] / "custom_components" / "padspan_ha" / "www" / "padspan-ha"


def _js(p: Path) -> str:
    return p.read_text(encoding="utf-8").replace("\r\n", "\n")


def test_the_move_put_lays_a_patch_over_the_record_and_never_sends_the_height() -> None:
    maps = _js(_WWW / "views" / "maps.js")
    put = maps[maps.index("export function _laMovePut("):maps.index("// Live Aboard's heights, on the placement records")]
    assert "return (eid, x_m, y_m, patch) => {" in put
    assert "const { z_m, ...lp } = rec;" in put, "a move never sends back an old copy of a height"
    assert '{ entity_id: eid, ...lp, ...(patch || {}), x_m, y_m }' in put


def test_the_edit_context_passes_the_patch_and_the_saved_record() -> None:
    la = _js(_WWW / "views" / "live_aboard.js")
    assert "move: (eid, x, y, patch) => lastP.moves(eid, x, y, patch)," in la
    assert 'placement: (eid) => {' in la and "lastP.records()" in la


def test_undo_puts_the_record_back_that_a_box_or_a_tap_move_changed() -> None:
    ed = _js(_WWW / "views" / "live_aboard_edit.js")
    # Each save pushes the record as it was, and a draft change marks the draft as the newest thing done.
    assert ed.count("placeStack.push({ eid, before }); lastWas = \"place\";") >= 2, "the boxes and the tap-move"
    assert 'if (!back) { placeStack.push({ eid, before }); lastWas = "place"; }' in ed, "Put it back is not a step"
    assert 'if (!draft || saving || !draft.change(step, group)) return false;\n    lastWas = "draft";' in ed
    # Undo takes the placement step when it was the last, or when the draft has nothing, and the button stays on for it.
    assert 'if (placeStack.length && (lastWas === "place" || !(draft && draft.canUndo))) { undoPlace(); return; }' in ed
    assert "bUndo.disabled = !on || saving || (!draft.canUndo && !placeStack.length);" in ed
    undo = ed[ed.index("async function undoPlace(){"):ed.index("async function placeSet(")]
    assert "{ rotation: b.rotation, width_cm: b.width_cm, height_cm: b.height_cm }" in undo
    assert "placeStack.push(e);" in undo, "a failed undo keeps its step"


def test_the_sheet_has_a_box_for_each_value_and_saves_each_one_alone() -> None:
    ed = _js(_WWW / "views" / "live_aboard_edit.js")
    assert "    placeBoxes(eid, info);\n" in ed, "moveRow draws them"
    boxes = ed[ed.index("function placeBoxes(eid, info){"):ed.index("function placeAt(x, y){")]
    for label in ("Place across (m)", "Place down (m)", "Turn (°)", "Width (cm)", "Length (cm)"):
        assert f't("{label}")' in boxes, label
    assert "placeSet(eid, v, y)" in boxes and "placeSet(eid, x, v)" in boxes
    assert "{ rotation: v % 360 }" in boxes and "{ width_cm: v }" in boxes and "{ height_cm: v }" in boxes
    assert "if (!rec || !(ctx.canMove && ctx.canMove())) return;" in boxes, "only where the host can move it"
    save = ed[ed.index("async function placeSet(eid, x, y, patch){"):ed.index("function placeBoxes(eid, info){")]
    assert "await ctx.move(eid, DRAFT.mm(x), DRAFT.mm(y), patch);" in save and "if (saving) return;" in save


def test_a_device_is_dragged_over_its_floor_at_its_own_height() -> None:
    """Live Aboard's Edit (T0389): a press on a placeable device drags it, a press that stays still picks it."""
    ed = _js(_WWW / "views" / "live_aboard_edit.js")
    assert 'gesture = { kind: "devdrag", eid: dev.eid, x0: x, y0: y, moved: false, to: null };\n        return "drag";' in ed
    assert "if (ctx.canMove && ctx.canMove() && ctx.device(dev.eid) && ctx.device(dev.eid).at) {" in ed
    plane = ed[ed.index("function planeAtDevice(eid, x, y){"):ed.index("  function move(e){")]
    assert "const k = (info.at.y - r.origin.y) / r.direction.y;" in plane, "the plane at the device's height"
    assert "return { x: r.origin.x + r.direction.x * k, y: r.origin.z + r.direction.z * k };" in plane
    # The drop saves the place alone (x and y), so the height stays, and it is one Undo step like a tap-move.
    assert "if (g.moved && g.to) moveTo(g.eid, g.to.x, g.to.y);\n      else select({ eid: g.eid });" in ed
    assert "await ctx.move(eid, DRAFT.mm(x), DRAFT.mm(y));" in ed
    # The ring follows the pointer while it is dragged.
    assert 'const dragTo = on && gesture && gesture.kind === "devdrag" && gesture.moved && gesture.to ? gesture.to : null;' in ed


def test_the_wheel_over_the_picked_device_turns_it_five_degrees_and_ctrl_scales_it() -> None:
    ed = _js(_WWW / "views" / "live_aboard_edit.js")
    wheel = ed[ed.index("const WHEEL_TURN = 5,"):ed.index("  function cancel(){")]
    assert "WHEEL_TURN = 5, WHEEL_SCALE = 1.1" in wheel
    assert "if (e.ctrlKey) wheelAcc.scale += dir; else wheelAcc.turn += dir * WHEEL_TURN;" in wheel
    assert 'h.kind === "device" && h.eid === eid' in wheel, "only over the picked device: the wheel zooms elsewhere"
    # Steps that come during a save add up and go in the next one, through the same save as the number boxes. The editor
    # holds no timer (test_live_aboard_edit.py).
    assert "await placeSet(a.eid, rec.x_m, rec.y_m, patch);" in wheel and "setTimeout" not in wheel
    assert "if (saving || wheelBusy || !wheelAcc) return;" in wheel
    assert "patch.rotation = (((rec.rotation + a.turn) % 360) + 360) % 360;" in wheel
    assert "patch.width_cm = fit(rec.width_cm); patch.height_cm = fit(rec.height_cm);" in wheel
    assert "holdLeave, wheel," in ed
    la = _js(_WWW / "views" / "live_aboard.js")
    assert "if (editor && editor.active && editor.wheel && editor.wheel(e)) return;" in la
    assert la.index("editor.wheel(e)") < la.index("const f = Math.exp(Math.max(-200"), "before the zoom"


def test_transform_mode_never_switches_a_device_on_a_tap() -> None:
    """Mapping → Atlas builder, Transform on: a plain tap selects, so no light or fan is actuated (T0389)."""
    maps = _js(_WWW / "views" / "maps.js")
    assert "if (!hasModifier && !longPressed && !o.mapState._lightsTransform) {\n            if (o.toggle) o.toggle(eid);" in maps
