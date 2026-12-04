import { filesystem_initialized, load_children, visible_entries, type dir_handle, type fs_node } from "../../fs/opfs.ts"
import { resolve } from "../../fs/vfs.ts"
import { account_identity } from "../../fs/account.ts"
import { can_browse, can_read, can_create } from "../../fs/permissions.ts"
import { mime_from_name } from "../../../shared/mime.ts"
import type { Map_Graph } from "./model.ts"
import { state, text } from "../../index.ts"
import type { Map_Document } from "./document.ts"
/** Root grouping is seeded once; subsequent edits and existing placements are retained. */
export function root_layout(document: Map_Document, graph: Map_Graph): void {
    if (document.root_groups) return
    document.root_groups = true
    const groups = [[text("map_group_user_data"), "home", "root"], [text("map_group_packages"), "bin", "sbin", "usr", "lib", "opt"], [text("map_group_configurations"), "etc", "var", "srv"], [text("map_group_system"), "boot", "dev", "proc", "sys"], [text("map_group_storage"), "mnt", "run", "media", "tmp"]]
    groups.forEach(([name, ...entries], row) => {
        const y = 80 + row * 160, id = `root-group-${row}`
        document.decorations.push({ id, kind: "rectangle", x: 0, y: y - 40, width: 840, height: 120, text: name, color: "#56b7c7", border: "primary", fill: false })
        entries.forEach((name, column) => { const node = graph.nodes.find(node => node.name === name); if (node && !document.positions[node.id]) document.positions[node.id] = { x: 40 + column * 160, y } })
    })
}
export function file_icon(node: { kind?: string, name: string }): string {
    return node.kind === "folder" ? state.data?.folder_icon || state.data?.icons?.folder || "" : state.data?.mimes.find(item => item.mime === mime_from_name(node.name))?.icon || state.data?.file_icon || state.data?.icons?.file || ""
}
export async function directory_graph(path = account_identity().home): Promise<{ graph: Map_Graph, node: fs_node, directory?: dir_handle }> {
    await filesystem_initialized()
    const node = await resolve(path)
    if (!node || !can_browse(node)) throw new Error("Directory is unavailable")
    await load_children(node)
    return { node, directory: can_create(node) ? node.handle as dir_handle : undefined,
        graph: { nodes: visible_entries(node.children || []).filter(child => child.name !== ".jazu-desktop.json").map(child => ({
            id: `file:${child.path}`, name: child.name, link: `file://${child.path}`, kind: child.kind === "dir" ? "folder" : "file", info: child.info, icon: file_icon({ kind: child.kind === "dir" ? "folder" : "file", name: child.name }),
        })), edges: [] } }
}
export async function preview_file(path: string): Promise<Blob | null> {
    const mime = mime_from_name(path)
    if (!/^(image\/(png|jpeg|webp|gif|avif)|video\/|audio\/|text\/|application\/(json|javascript|xml|x-python))/.test(mime)) return null
    const node = await resolve(path)
    if (!node || !can_read(node) || !node.handle) return null
    const file = await (node.handle as import("../../fs/opfs.ts").file_handle).getFile()
    return file.size < 20e6 ? new Blob([file], { type: mime }) : null
}
