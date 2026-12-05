import { test } from "node:test"
import assert from "node:assert/strict"
import { joined_corners } from "../../../../desk/menu/map/corners.ts"
const box = { x: 40, y: 40, width: 160, height: 40 }
test("isolated and contained nodes retain rounding", () => {
    assert.deepEqual(joined_corners(box, [box, { x: 0, y: 0, width: 400, height: 400 }]), [false, false, false, false])
})
test("stacked and side-by-side nodes square shared corners", () => {
    assert.deepEqual(joined_corners(box, [box, { ...box, y: 0 }]), [true, true, false, false])
    assert.deepEqual(joined_corners(box, [box, { ...box, x: 200 }]), [false, true, true, false])
    assert.deepEqual(joined_corners(box, [box, { ...box, y: 80 }]), [false, false, true, true])
    assert.deepEqual(joined_corners(box, [box, { ...box, x: -120 }]), [true, false, false, true])
})
test("T junctions and diagonal four-way meetings close gaps, separated boxes do not", () => {
    assert.deepEqual(joined_corners(box, [{ x: 0, y: 0, width: 400, height: 40 }]), [true, true, false, false])
    assert.deepEqual(joined_corners(box, [{ x: 200, y: 80, width: 80, height: 80 }]), [false, false, true, false])
    assert.deepEqual(joined_corners(box, [{ ...box, y: 81 }]), [false, false, false, false])
})
