/** Safe, opt-in file previews and bounded embedded directory desktops; never execute file content. */
import { directory_graph, root_layout, file_icon } from "./directory.ts"
import { map_storage } from "./storage.ts"
import { place_nodes, type Map_Graph } from "./model.ts"
import type { Map_Document } from "./document.ts"
export type Directory_Preview = { graph: Map_Graph, document: Map_Document }
export async function read_directory_preview(path: string, key: string): Promise<Directory_Preview> {
    const result = await directory_graph(path), storage = await map_storage(key, result.directory), document = await storage.read()
    if (path === "/") root_layout(document, result.graph)
    return { graph: result.graph, document }
}
export function directory_preview(value: Directory_Preview, width: number, height: number, layout: string): HTMLElement {
    const host = document.createElement("div"), world = document.createElement("div")
    host.className = "desk_map_subdesk"; world.className = "desk_map_subdesk_world"; host.append(world)
    const nodes = place_nodes(value.graph, layout).map(node => ({ ...node, width: 120, height: 40, ...value.document.positions[node.id] }))
    const all = [...nodes, ...value.document.decorations], left = Math.min(0, ...all.map(node => node.x)), top = Math.min(0, ...all.map(node => node.y)), right = Math.max(160, ...all.map(node => node.x + (node.width || 120))), bottom = Math.max(80, ...all.map(node => node.y + (node.height || 40)))
    const scale = Math.min(1, Math.max(1, width - 12) / (right - left + 24), Math.max(1, height - 36) / (bottom - top + 24))
    world.style.transform = `translate(${6 - left * scale}px,${6 - top * scale}px) scale(${scale})`
    for (const item of value.document.decorations) {
        const box = document.createElement("div"); box.className = `desk_map_decoration desk_map_decoration_${item.kind}`
        Object.assign(box.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.width}px`, height: `${item.height}px`, "--decoration-color": item.color, "--decoration-border": item.border === "none" ? "transparent" : item.border === "primary" || !item.border ? "var(--map-primary)" : item.border })
        box.style.setProperty("--decoration-color", item.color); box.style.setProperty("--decoration-border", item.border === "none" ? "transparent" : item.border === "primary" || !item.border ? "var(--map-primary)" : item.border)
        if (item.fill) box.style.backgroundColor = item.color
        if (item.kind === "image" && item.image) { const image = document.createElement("img"); image.src = item.image; image.alt = item.text; box.append(image) }
        else if (item.kind === "rectangle") { const title = document.createElement("span"); title.className = "desk_map_group_title"; title.textContent = item.text; box.append(title) }
        else { box.textContent = item.text; box.style.color = item.color; box.style.whiteSpace = "pre-wrap" }
        world.append(box)
    }
    for (const node of nodes) {
        const tile = document.createElement("div"), icon = document.createElement("span"), name = document.createElement("span")
        tile.className = "desk_map_subdesk_node"; tile.tabIndex = 0; tile.setAttribute("role", "link"); tile.dataset.mapOpenPath = node.id.slice(5); tile.dataset.mapOpenKind = node.kind
        Object.assign(tile.style, { left: `${node.x}px`, top: `${node.y}px`, width: `${node.width}px`, height: `${node.height}px` })
        icon.className = "desk_map_icon"; icon.ariaHidden = "true"; icon.textContent = file_icon(node); name.className = "desk_map_node_name"; name.textContent = node.name; tile.title = node.name; tile.append(icon, name); world.append(tile)
        tile.addEventListener("keydown", event => { if (event.target === tile && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); event.stopPropagation(); tile.click() } })
    }
    return host
}
