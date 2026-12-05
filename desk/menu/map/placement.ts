/** Stable file placement: walk each diagonal downward first, preserving all saved positions. */
import { cell, snap, type Point } from "./geometry.ts"
import type { Map_Document } from "./document.ts"
import type { Map_Graph } from "./model.ts"
export type Box = Point & { width: number, height: number }
export function free_position(width: number, height: number, occupied: Box[], origin: Point = { x: cell, y: cell }): Point {
    for (let diagonal = 0; ; diagonal++) for (let x = 0; x <= diagonal; x++) {
        const point = { x: snap(origin.x) + x * cell, y: snap(origin.y) + (diagonal - x) * cell }
        if (!occupied.some(box => point.x < box.x + box.width && point.x + width > box.x && point.y < box.y + box.height && point.y + height > box.y)) return point
    }
}
export function place_directory(graph: Map_Graph, document: Map_Document): boolean {
    const occupied: Box[] = graph.nodes.flatMap(node => { const at = document.positions[node.id]; return at ? [{ ...at, width: at.width || cell * 4, height: at.height || cell }] : [] })
    let changed = false
    for (const node of graph.nodes) if (!document.positions[node.id]) {
        const width = node.width || cell * 4, height = node.height || cell, at = free_position(width, height, occupied)
        document.positions[node.id] = { ...at, width, height }; occupied.push({ ...at, width, height }); changed = true
    }
    return changed
}
