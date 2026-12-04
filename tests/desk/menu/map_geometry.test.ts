import { test } from "node:test"
import assert from "node:assert/strict"
import { connector, move_segment, orthogonal, snap } from "../../../desk/menu/map/geometry.ts"
import { read_document } from "../../../desk/menu/map/document.ts"
test("connector elbows stay orthogonal and keep ports fixed when end or middle segments move", () => {
    const from = { x: 160, y: 80 }, to = { x: 400, y: 240 }, points = connector(from, to)
    for (let index = 0; index < points.length - 1; index++) {
        const next = connector(from, to, move_segment(points, index, { x: 93, y: 51 }))
        assert.deepEqual(next[0], from); assert.deepEqual(next.at(-1), to)
        for (let n = 1; n < next.length; n++) assert.ok(next[n].x === next[n - 1].x || next[n].y === next[n - 1].y)
        assert.ok(next.every(point => point.x % 40 === 0 && point.y % 40 === 0))
    }
    assert.equal(snap(93), 80); assert.equal(snap(-93), -80)
    assert.equal(orthogonal([{ x: 0, y: 0 }, { x: 40, y: 40 }]).length, 3)
})
test("persisted maps reject malformed coordinates, image protocols and oversized resource dimensions", () => {
    const value = read_document({ version: 1, positions: { good: { x: 40, y: 80, width: 120 }, bad: { x: 0, y: Infinity }, huge: { x: 0, y: 0, width: 1e9 } }, routes: { good: [{ x: 0, y: 0 }], bad: [{ x: NaN, y: 0 }] }, decorations: [{ id: "unsafe", x: 0, y: 0, width: 40, height: 40, kind: "image", text: "", color: "#000000", image: "javascript:alert(1)" }] })
    assert.deepEqual(value.positions.good, { x: 40, y: 80, width: 120 }); assert.equal(value.positions.bad, undefined); assert.equal(value.positions.huge.width, undefined)
    assert.equal(value.routes.bad, undefined); assert.deepEqual(value.decorations, [])
})

test("dragging elbows onto adjacent sides merges duplicate and reversed segments", () => {
    const from = { x: 0, y: 0 }, to = { x: 240, y: 80 }, points = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 40 }, { x: 160, y: 40 }, { x: 160, y: 80 }, to]
    const merged = connector(from, to, move_segment(points, 2, { x: 0, y: -40 }))
    assert.deepEqual(merged, [from, { x: 160, y: 0 }, { x: 160, y: 80 }, to])
    assert.deepEqual(orthogonal([{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 80 }]), [{ x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 80 }])
})

test("preview flags, fill and custom borders survive bounded document loading", () => {
    const value = read_document({ version: 1, positions: { folder: { x: 40, y: 80, preview: true } }, decorations: [{ id: "box", x: 0, y: 0, width: 160, height: 80, kind: "rectangle", text: "", color: "#123456", border: "#abcdef", fill: true }], root_groups: true })
    assert.equal(value.positions.folder.preview, true); assert.equal(value.decorations[0].border, "#abcdef"); assert.equal(value.decorations[0].fill, true); assert.equal(value.root_groups, true)
})
