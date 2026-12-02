/* Renderer rectangles are CSS pixels; only the main process knows the trusted OS viewport and zoom. */
import type { Native_Rect } from "../../../shared/host/desktop.ts"
export function project_rectangle(rect: Native_Rect, viewport: Native_Rect, zoom: number, scale: number, native_origin = { x: viewport.x * scale, y: viewport.y * scale }): Native_Rect {
    if (![zoom, scale].every(value => Number.isFinite(value) && value > 0 && value <= 16)) throw new Error("Invalid desktop scale")
    // Clip to the content viewport so page-controlled rectangles cannot cover native chrome or other monitors.
    const left = Math.max(0, rect.x * zoom), top = Math.max(0, rect.y * zoom)
    const right = Math.min(viewport.width, (rect.x + rect.width) * zoom), bottom = Math.min(viewport.height, (rect.y + rect.height) * zoom)
    if (right <= left || bottom <= top) throw new Error("Native slot is outside the desktop viewport")
    return { x: Math.round(native_origin.x + left * scale), y: Math.round(native_origin.y + top * scale), width: Math.max(1, Math.round((right - left) * scale)), height: Math.max(1, Math.round((bottom - top) * scale)) }
}
