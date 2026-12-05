import { test } from "node:test"
import assert from "node:assert/strict"
import { marquee_bounds, intersects_selection, selection_delta, type Selection_Item } from "../../../../desk/menu/map/selection.ts"
const node: Selection_Item = { key: "node:a", id: "a", kind: "node", x: 40, y: 80, width: 120, height: 80 }
const wire: Selection_Item = { key: "decoration:a", id: "a", kind: "decoration", x: 60, y: 180, width: 160, height: 80, path: [{ x: 60, y: 180 }, { x: 140, y: 180 }, { x: 140, y: 260 }, { x: 220, y: 260 }] }
test("marquee hits partial intersections in either drag direction", () => {
    assert.deepEqual(marquee_bounds({ x: 220, y: 190 }, { x: 20, y: 60 }), { x: 20, y: 60, width: 200, height: 130 })
    assert.equal(intersects_selection({ x: 150, y: 150, width: 10, height: 10 }, node), true)
    assert.equal(intersects_selection({ x: 160, y: 90, width: 10, height: 10 }, node), true)
    assert.equal(intersects_selection({ x: 161, y: 90, width: 10, height: 10 }, node), false)
})
test("free elbows select their paths without selecting empty space in their bounds", () => {
    assert.equal(intersects_selection({ x: 130, y: 210, width: 20, height: 20 }, wire), true)
    assert.equal(intersects_selection({ x: 80, y: 210, width: 20, height: 20 }, wire), false)
})
test("one shared group delta preserves offsets across mixed grid resolutions", () => {
    const mixed = selection_delta({ x: 63, y: -25 }, [node, wire])
    assert.deepEqual(mixed, { x: 80, y: -40 })
    assert.equal((wire.x + mixed.x) - (node.x + mixed.x), wire.x - node.x)
    assert.deepEqual(selection_delta({ x: 23, y: 17 }, [wire]), { x: 20, y: 20 })
    assert.deepEqual(selection_delta({ x: 23, y: 17 }, []), { x: 0, y: 0 })
})
test("group movement bounds clamp the shared delta instead of distorting members", () => {
    const items = [node, { ...node, key: "node:b", id: "b", x: 999920 }]
    assert.deepEqual(selection_delta({ x: 200, y: 0 }, items), { x: 40, y: 0 })
})
