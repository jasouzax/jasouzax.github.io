/** World-space grid and orthogonal connector geometry, independent of pan and zoom. */
export const cell = 40
export const connector_cell = cell / 2
export const snap_connector = (value: number) => Math.round(value / connector_cell) * connector_cell
export type Point = { x: number, y: number }
export const snap = (value: number) => Math.round(value / cell) * cell
export function orthogonal(points: Point[]): Point[] {
    const result: Point[] = []
    for (const point of points) {
        const previous = result.at(-1)
        if (previous && previous.x !== point.x && previous.y !== point.y) result.push({ x: point.x, y: previous.y })
        if (!previous || previous.x !== point.x || previous.y !== point.y) result.push({ ...point })
        // Collapse both straight runs and doubled-back elbows after snapped segments meet.
        while (result.length >= 3) {
            const [a, b, c] = result.slice(-3)
            if (a.x === b.x && b.x === c.x || a.y === b.y && b.y === c.y) result.splice(result.length - 2, 1)
            else break
        }
        if (result.length > 1 && result.at(-1)!.x === result.at(-2)!.x && result.at(-1)!.y === result.at(-2)!.y) result.pop()
    }
    return result
}
export function connector(from: Point, to: Point, bends?: Point[]): Point[] {
    const middle = to.x - from.x >= cell * 2 ? [{ x: snap_connector((from.x + to.x) / 2), y: from.y }, { x: snap_connector((from.x + to.x) / 2), y: to.y }] : [
        { x: from.x + cell, y: from.y }, { x: from.x + cell, y: Math.min(from.y, to.y) - cell * 3 },
        { x: to.x - cell, y: Math.min(from.y, to.y) - cell * 3 }, { x: to.x - cell, y: to.y },
    ]
    return orthogonal([from, ...(bends?.length ? bends : middle), to])
}
export const path_data = (points: Point[]) => points.map((point, i) => `${i ? "L" : "M"}${point.x},${point.y}`).join(" ")
export function move_segment(points: Point[], index: number, delta: Point): Point[] {
    if (!points[index + 1]) return points.slice(1, -1)
    const next = points.map(point => ({ ...point })), a = next[index], b = next[index + 1]
    if (a.y === b.y) a.y = b.y = snap_connector(a.y + delta.y)
    else a.x = b.x = snap_connector(a.x + delta.x)
    // Keep ports fixed while allowing the first/last segment to acquire an extra elbow.
    const start = points[0], end = points.at(-1)!
    return orthogonal([start, ...next, end]).slice(1, -1)
}

/** Decorative elbow in local coordinates; directions retain the user's drag orientation. */
export function elbow_points(width: number, height: number, reverse_x = false, reverse_y = false): Point[] {
    const from = { x: reverse_x ? width : 0, y: reverse_y ? height : 0 }, to = { x: reverse_x ? 0 : width, y: reverse_y ? 0 : height }
    const middle = snap_connector(width / 2)
    return orthogonal([from, { x: middle, y: from.y }, { x: middle, y: to.y }, to])
}

/** Move one free endpoint, retaining the adjoining segment's original direction. */
export function move_endpoint(points: Point[], end: number, delta: Point): Point[] {
    if (points.length < 2) return points
    if (end !== 0) return move_endpoint([...points].reverse(), 0, delta).reverse()
    const next = points.map(point => ({ ...point })), horizontal = points[0].y === points[1].y
    next[0] = { x: snap_connector(points[0].x + delta.x), y: snap_connector(points[0].y + delta.y) }
    if (next.length === 2) next.splice(1, 0, horizontal ? { x: next[1].x, y: next[0].y } : { x: next[0].x, y: next[1].y })
    else if (horizontal) next[1].y = next[0].y
    else next[1].x = next[0].x
    const result = orthogonal(next)
    return result.length >= 2 ? result : points
}
/** Store a free path relative to its bounds, without changing the path when bounds change. */
export function elbow_bounds(points: Point[]) {
    const x = Math.min(...points.map(p => p.x)), y = Math.min(...points.map(p => p.y))
    return { x, y, width: Math.max(connector_cell, Math.max(...points.map(p => p.x)) - x), height: Math.max(connector_cell, Math.max(...points.map(p => p.y)) - y), points: points.map(p => ({ x: p.x - x, y: p.y - y })) }
}

/** Resize from a fixed opposite edge; dimensions and positions stay on full cells. */
export function resize_rectangle(box: Point & { width: number, height: number }, edge: string, delta: Point) {
    let { x, y, width, height } = box
    if (edge.includes("w")) { width = Math.min(4000, Math.max(cell, snap(box.width - delta.x))); x = box.x + box.width - width }
    if (edge.includes("e")) width = Math.min(4000, Math.max(cell, snap(box.width + delta.x)))
    if (edge.includes("n")) { height = Math.min(4000, Math.max(cell, snap(box.height - delta.y))); y = box.y + box.height - height }
    if (edge.includes("s")) height = Math.min(4000, Math.max(cell, snap(box.height + delta.y)))
    return { x, y, width, height }
}
