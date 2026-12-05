/** Selection is transient; all hit testing and group deltas use world coordinates. */
import { cell, connector_cell, snap, snap_connector, type Point } from "./geometry.ts"
export type Selection_Item = Point & { key: string, id: string, kind: "node" | "decoration", width: number, height: number, path?: Point[] }
export function marquee_bounds(start: Point, end: Point) {
    return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.abs(end.x - start.x), height: Math.abs(end.y - start.y) }
}
type Box = Point & { width: number, height: number }
const overlap = (a: Box, b: Box) => a.x <= b.x + b.width && a.x + a.width >= b.x && a.y <= b.y + b.height && a.y + a.height >= b.y
export function intersects_selection(box: Box, item: Selection_Item): boolean {
    if (!item.path) return overlap(box, item)
    // Orthogonal wires select by their painted path, not empty space inside their bounds.
    return item.path.slice(1).some((end, i) => { const start = item.path![i]; return overlap(box, { x: Math.min(start.x, end.x) - 2, y: Math.min(start.y, end.y) - 2, width: Math.abs(end.x - start.x) + 4, height: Math.abs(end.y - start.y) + 4 }) })
}
export function selection_delta(delta: Point, items: Selection_Item[]): Point {
    const round = items.length && items.every(item => item.kind === "decoration" && item.path) ? snap_connector : snap
    const unit = round === snap ? cell : connector_cell
    // Clamp one shared delta so no member loses its relative placement or storage validity.
    const axis = (key: "x" | "y") => {
        const low = Math.ceil((-999960 - Math.min(...items.map(item => item[key]))) / unit) * unit, high = Math.floor((999960 - Math.max(...items.map(item => item[key]))) / unit) * unit
        return Math.max(low, Math.min(high, round(delta[key])))
    }
    return items.length ? { x: axis("x"), y: axis("y") } : { x: 0, y: 0 }
}
