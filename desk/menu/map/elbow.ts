/** SVG paint and optional path handles shared by live maps and inert folder previews. */
import { elbow_points, path_data, type Point } from "./geometry.ts"
import type { Decoration } from "./document.ts"
export const elbow_path = (item: Decoration): Point[] => item.points && item.points.length >= 2 ? item.points : elbow_points(item.width!, item.height!, item.reverse_x, item.reverse_y)
export function elbow_drawing(item: Decoration, labels?: { segment: string, start: string, end: string }): SVGSVGElement {
    const ns = "http://www.w3.org/2000/svg"
    const element = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string>) => { const node = document.createElementNS(ns, tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node }
    const drawing = element("svg", { class: "desk_map_elbow" }), points = elbow_path(item), end = points.at(-1)!, previous = points.at(-2)!
    if (!labels) drawing.setAttribute("aria-hidden", "true")
    drawing.append(element("path", { d: path_data(points), class: "desk_map_elbow_line" }))
    for (const [position, point, neighbor, style] of [["start", points[0], points[1], item.start_style || "none"], ["end", end, previous, item.end_style || "arrow"]] as const) {
        if (style === "none") continue
        const dx = Math.sign(point.x - neighbor.x), dy = Math.sign(point.y - neighbor.y)
        const a = { x: point.x - dx * 8 - dy * 4, y: point.y - dy * 8 + dx * 4 }, b = { x: point.x - dx * 8 + dy * 4, y: point.y - dy * 8 - dx * 4 }
        const d = style === "arrow" ? `M${a.x},${a.y}L${point.x},${point.y}L${b.x},${b.y}` : `M${point.x},${point.y}L${a.x},${a.y}L${point.x - dx * 16},${point.y - dy * 16}L${b.x},${b.y}Z`
        drawing.append(element("path", { d, class: "desk_map_elbow_marker", "data-map-marker-position": position, "data-map-marker-type": style }))
    }
    if (labels) {
        for (let i = 0; i < points.length - 1; i++) drawing.append(element("path", { d: path_data([points[i], points[i + 1]]), class: "desk_map_edge_handle", "data-map-elbow-segment": String(i), tabindex: "0", role: "slider", "aria-label": labels.segment, "aria-valuenow": "0" }))
        for (const index of [0, points.length - 1]) drawing.append(element("circle", { cx: String(points[index].x), cy: String(points[index].y), r: "5", class: "desk_map_elbow_endpoint", "data-map-elbow-endpoint": index === 0 ? "start" : "end", tabindex: "0", role: "slider", "aria-label": index === 0 ? labels.start : labels.end, "aria-valuenow": "0" }))
    }
    return drawing
}
