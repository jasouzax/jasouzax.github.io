/** World-space grid and orthogonal connector geometry, independent of pan and zoom. */
export const cell = 40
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
    const middle = to.x - from.x >= cell * 2 ? [{ x: snap((from.x + to.x) / 2), y: from.y }, { x: snap((from.x + to.x) / 2), y: to.y }] : [
        { x: from.x + cell, y: from.y }, { x: from.x + cell, y: Math.min(from.y, to.y) - cell * 3 },
        { x: to.x - cell, y: Math.min(from.y, to.y) - cell * 3 }, { x: to.x - cell, y: to.y },
    ]
    return orthogonal([from, ...(bends?.length ? bends : middle), to])
}
export const path_data = (points: Point[]) => points.map((point, i) => `${i ? "L" : "M"}${point.x},${point.y}`).join(" ")
export function move_segment(points: Point[], index: number, delta: Point): Point[] {
    if (!points[index + 1]) return points.slice(1, -1)
    const next = points.map(point => ({ ...point })), a = next[index], b = next[index + 1]
    if (a.y === b.y) a.y = b.y = snap(a.y + delta.y)
    else a.x = b.x = snap(a.x + delta.x)
    // Keep ports fixed while allowing the first/last segment to acquire an extra elbow.
    const start = points[0], end = points.at(-1)!
    return orthogonal([start, ...next, end]).slice(1, -1)
}
