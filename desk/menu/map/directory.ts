import { filesystem_initialized, fs_root, is_shared_filesystem, load_children, visible_entries, type dir_handle, type fs_node } from "../../fs/opfs.ts"
import { resolve } from "../../fs/vfs.ts"
import { account_identity } from "../../fs/account.ts"
import { can_browse, can_read, can_create } from "../../fs/permissions.ts"
import { mime_from_name } from "../../../shared/mime.ts"
import type { Map_Graph } from "./model.ts"
import { state, text } from "../../index.ts"
import { seed_root_layout } from "./root_layout.ts"
import type { Map_Document } from "./document.ts"
/** Root templates preserve customized positions and decorations across revisions. */
export function root_layout(document: Map_Document, graph: Map_Graph): boolean {
    return seed_root_layout(document, graph, { user: text("map_group_user_panel"), configurations: text("map_group_configurations"), system: text("map_group_system_panel"), environment: text("map_group_environment_panel"), media: text("map_group_media") })
}
export function file_icon(node: { kind?: string, name: string }): string {
    return node.kind === "folder" ? state.data?.folder_icon || state.data?.icons?.folder || "" : state.data?.mimes.find(item => item.mime === mime_from_name(node.name))?.icon || state.data?.file_icon || state.data?.icons?.file || ""
}
export async function directory_graph(path = account_identity().home): Promise<{ graph: Map_Graph, node: fs_node, directory?: dir_handle, readonly: boolean, shared_root: boolean }> {
    await filesystem_initialized()
    const root = fs_root(), root_handle = root?.handle
    const node = await resolve(path)
    if (!node || !can_browse(node)) throw new Error("Directory is unavailable")
    const handle = node.handle
    await load_children(node)
    if (root !== fs_root() || root_handle !== fs_root()?.handle || handle !== node.handle) throw new Error("Filesystem changed; reopen this directory")
    return { node, directory: node.handle as dir_handle | undefined, readonly: !can_create(node), shared_root: path === "/" && is_shared_filesystem(),
        graph: { nodes: visible_entries(node.children || []).filter(child => ![".jazu-desktop.json", ".jazu-desktop.backups"].includes(child.name)).map(child => ({
            id: `file:${child.path}`, name: child.name, link: `file://${child.path}`, kind: child.kind === "dir" ? "folder" : "file", info: child.info, icon: file_icon({ kind: child.kind === "dir" ? "folder" : "file", name: child.name }),
        })), edges: [] } }
}
export async function preview_file(path: string): Promise<Blob | null> {
    const mime = mime_from_name(path)
    if (!/^(image\/(png|jpeg|webp|gif|avif|svg\+xml)|video\/|audio\/|text\/|application\/(json|javascript|xml|x-python))/.test(mime)) return null
    const node = await resolve(path)
    if (!node || !can_read(node) || !node.handle) return null
    const file = await (node.handle as import("../../fs/opfs.ts").file_handle).getFile()
    return mime.startsWith("video/") || mime.startsWith("audio/") || file.size < 20e6 ? new Blob([file], { type: mime }) : null
}
