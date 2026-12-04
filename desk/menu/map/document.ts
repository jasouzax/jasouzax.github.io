import type { Point } from "./geometry.ts"
export type Placement = Point & { width?: number, height?: number, preview?: boolean }
export type Decoration = Placement & { id: string, kind: "text" | "rectangle" | "image", text: string, color: string, image?: string, border?: string, fill?: boolean }
export type Map_Document = { version: 1, positions: Record<string, Placement>, routes: Record<string, Point[]>, decorations: Decoration[], root_groups?: boolean, view?: Point & { scale: number } }
export const empty_document = (): Map_Document => ({ version: 1, positions: Object.create(null), routes: Object.create(null), decorations: [] })
const point = (v: any): v is Point => v && Number.isFinite(v.x) && Number.isFinite(v.y) && Math.abs(v.x) < 1e6 && Math.abs(v.y) < 1e6
export function read_document(value: unknown): Map_Document {
    const result = empty_document(), input = value as Map_Document
    if (!input || input.version !== 1) return result
    if (input.positions && typeof input.positions === "object") for (const [id, position] of Object.entries(input.positions).slice(0, 2000)) if (point(position)) result.positions[id] = { x: position.x, y: position.y, ...(typeof position.preview === "boolean" ? { preview: position.preview } : {}), ...(Number.isFinite(position.width) && position.width! >= 40 && position.width! <= 4000 ? { width: position.width } : {}), ...(Number.isFinite(position.height) && position.height! >= 40 && position.height! <= 4000 ? { height: position.height } : {}) }
    if (input.routes && typeof input.routes === "object") for (const [id, points] of Object.entries(input.routes).slice(0, 2000)) if (Array.isArray(points) && points.length <= 128 && points.every(point)) result.routes[id] = points
    if (Array.isArray(input.decorations)) result.decorations = input.decorations.filter(d => point(d) && typeof d.id === "string" && ["text", "rectangle", "image"].includes(d.kind) && typeof d.text === "string" && d.text.length <= 4000 && /^#[a-f\d]{6}$/i.test(d.color) && Number.isFinite(d.width) && d.width! >= 40 && d.width! <= 4000 && Number.isFinite(d.height) && d.height! >= 40 && d.height! <= 4000 && (!d.image || /^data:image\/(png|jpeg|webp|gif);base64,[a-z\d+/=]+$/i.test(d.image) && d.image.length <= 8e6)).slice(0, 100)
    result.decorations = result.decorations.map(item => ({ ...item, border: item.border === "none" || /^#[a-f\d]{6}$/i.test(item.border || "") ? item.border : "primary", fill: item.fill === true }))
    if (input.root_groups === true) result.root_groups = true
    if (point(input.view) && Number.isFinite(input.view.scale) && input.view.scale >= .2 && input.view.scale <= 3) result.view = input.view
    return result
}
