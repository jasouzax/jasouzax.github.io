import { test } from "node:test"
import assert from "node:assert/strict"
import { free_position, place_directory, type Box } from "../../../../desk/menu/map/placement.ts"
import { empty_document } from "../../../../desk/menu/map/document.ts"
test("free cells follow downward-first diagonal order", () => {
    const occupied: Box[] = []
    for (const [x, y] of [[0, 0], [0, 1], [1, 0], [0, 2], [1, 1], [2, 0], [0, 3], [1, 2], [2, 1], [3, 0]]) {
        const at = free_position(40, 40, occupied, { x: 0, y: 0 })
        assert.deepEqual(at, { x: x * 40, y: y * 40 }); occupied.push({ ...at, width: 40, height: 40 })
    }
})
test("new files avoid full existing bounds and preserve positions across graph reorder", () => {
    const document = empty_document(); document.positions.saved = { x: 40, y: 40, width: 240, height: 160 }
    const graph = { nodes: [{ id: "new", name: "new" }, { id: "saved", name: "saved" }], edges: [] }
    assert.equal(place_directory(graph, document), true)
    assert.deepEqual(document.positions.new, { x: 40, y: 200, width: 120, height: 40 })
    graph.nodes.reverse(); assert.equal(place_directory(graph, document), false)
    assert.deepEqual(document.positions.saved, { x: 40, y: 40, width: 240, height: 160 })
})
