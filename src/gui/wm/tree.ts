/* i3 and Sway expose the same container tree and command result protocol. */
import type { Native_Window } from "../../../shared/host/desktop.ts"
export function tree_windows(value: any, sway = false): Native_Window[] {
    const out: Native_Window[] = []
    const visit = (node: any, parent?: any) => {
        if (!node || typeof node !== "object") return
        // Sway IPC removes titlebars from rect, while move/resize address the outer container.
        const decoration = sway && Number.isFinite(node.deco_rect?.height) ? node.deco_rect.height * (parent?.layout === "stacked" ? parent.nodes.length : 1) : 0
        if ((node.window || node.app_id) && node.rect && Number.isSafeInteger(node.id)) out.push({ id: String(node.id), title: String(node.name || "Untitled"), app: String(node.app_id || node.window_properties?.class || ""), x: node.rect.x, y: node.rect.y - decoration, width: node.rect.width, height: node.rect.height + decoration, ...(Number.isSafeInteger(node.window) && node.window > 0 ? { handle: `0x${node.window.toString(16)}` } : {}), ...(Number.isFinite(node.window_rect?.x) && Number.isFinite(node.window_rect?.y) ? { client: { x: node.rect.x + node.window_rect.x, y: node.rect.y + node.window_rect.y } } : {}) })
        for (const child of [...(node.nodes || []), ...(node.floating_nodes || [])]) visit(child, node)
    }
    visit(value)
    return out
}
export function check_result(text: string): void {
    const results = JSON.parse(text)
    if (!Array.isArray(results)) throw new Error("Invalid window manager response")
    const failure = results.find((result: { success?: boolean, error?: string }) => result.success !== true)
    if (failure) throw new Error(failure.error || "Window manager rejected the command")
}
