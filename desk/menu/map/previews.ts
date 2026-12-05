import { node_paint } from "./paint.ts"
import { paint_text, text_alignment } from "./text.ts"
import { paint_corners } from "./corners.ts"
/** Safe, opt-in file previews and bounded embedded directory desktops; never execute file content. */
import { directory_graph, root_layout, file_icon } from "./directory.ts"
import { place_directory } from "./placement.ts"
import { map_storage, type Map_Storage } from "./storage.ts"
import { place_nodes, type Map_Graph } from "./model.ts"
import { elbow_drawing } from "./elbow.ts"
import { cell, snap } from "./geometry.ts"
import { decoration_color, decoration_background, type Map_Document } from "./document.ts"
export type Directory_Preview = { graph: Map_Graph, document: Map_Document, storage: Map_Storage }
export async function read_directory_preview(path: string, key: string): Promise<Directory_Preview> {
    const result = await directory_graph(path), storage = await map_storage(key, result.directory, undefined, path, result.readonly), document = await storage.read()
    if (result.shared_root && !storage.exists) root_layout(document, result.graph)
    place_directory(result.graph, document)
    return { graph: result.graph, document, storage }
}
export function directory_preview(value: Directory_Preview, layout: string, offset = { x: 0, y: 0 }): HTMLElement {
    const host = document.createElement("div"), world = document.createElement("div")
    host.className = "desk_map_subdesk"; world.className = "desk_map_subdesk_world"; host.append(world); if (offset.x || offset.y) world.style.transform = `translate(${offset.x}px, ${offset.y}px)`
    // Keep the directory in world units. Enlarging its node reveals more cells.
    const nodes = place_nodes(value.graph, layout).map(node => {
        const at = value.document.positions[node.id]
        return { ...node, width: cell * 4, height: cell, ...at, x: snap(at?.x ?? node.x), y: snap(at?.y ?? node.y) }
    })
    for (const item of value.document.decorations) {
        const box = document.createElement("div"); box.className = `desk_map_decoration desk_map_decoration_${item.kind}`
        Object.assign(box.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.width}px`, height: `${item.height}px`, "--decoration-color": decoration_color(item), "--decoration-border": item.border === "none" ? "transparent" : item.border === "primary" || !item.border ? "var(--map-primary)" : item.border })
        box.style.setProperty("--decoration-color", decoration_color(item)); box.style.setProperty("--decoration-border", item.border === "none" ? "transparent" : item.border === "primary" || !item.border ? "var(--map-primary)" : item.border)
        box.style.backgroundColor = decoration_background(item)
        if (item.kind !== "rectangle" && !item.border) box.style.setProperty("--decoration-border", "transparent")
        if (item.kind === "elbow") box.append(elbow_drawing(item))
        else if (item.kind === "image" && item.image) { const image = document.createElement("img"); image.src = item.image; image.alt = item.text; box.append(image) }
        else if (item.kind === "rectangle") { const title = document.createElement("span"); title.className = "desk_map_group_title"; title.textContent = item.text; box.append(title) }
        else if (item.kind === "text") { text_alignment(box, item.align); const text = document.createElement("div"); text.className = "desk_map_text"; paint_text(text, item); box.append(text) }
        else { box.textContent = item.text; box.style.color = decoration_color(item); box.style.whiteSpace = "pre-wrap" }
        world.append(box)
    }
    for (const node of nodes) {
        const tile = document.createElement("div"), icon = document.createElement("span"), name = document.createElement("span")
        tile.className = "desk_map_subdesk_node"; tile.tabIndex = 0; tile.ariaLabel = node.name; tile.toggleAttribute("data-map-compact", node.width <= cell && node.height <= cell); tile.toggleAttribute("data-map-narrow", node.width <= cell); tile.setAttribute("role", "link"); tile.dataset.mapOpenPath = node.id.slice(5); tile.dataset.mapOpenKind = node.kind
        Object.assign(tile.style, { left: `${node.x}px`, top: `${node.y}px`, width: `${node.width}px`, height: `${node.height}px` })
        node_paint(tile, value.document.positions[node.id])
        icon.className = "desk_map_icon"; icon.ariaHidden = "true"; icon.textContent = file_icon(node); name.className = "desk_map_node_name"; name.textContent = node.name; tile.title = node.name; const head = document.createElement("div"); head.className = "desk_map_node_head"; head.append(icon, name); tile.append(head); world.append(tile)
        tile.addEventListener("keydown", event => { if (event.target === tile && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); tile.click() } })
    }
    paint_corners(world)
    return host
}
