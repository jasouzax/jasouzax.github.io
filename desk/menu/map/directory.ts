import { filesystem_initialized, load_children, visible_entries, type dir_handle, type fs_node } from "../../fs/opfs.ts"
import { resolve } from "../../fs/vfs.ts"
import { account_identity } from "../../fs/account.ts"
import { can_browse, can_read, can_create } from "../../fs/permissions.ts"
import { mime_from_name } from "../../../shared/mime.ts"
import type { Map_Graph } from "./model.ts"
export async function directory_graph(path = account_identity().home): Promise<{ graph: Map_Graph, node: fs_node, directory?: dir_handle }> {
    await filesystem_initialized()
    const node = await resolve(path)
    if (!node || !can_browse(node)) throw new Error("Directory is unavailable")
    await load_children(node)
    return { node, directory: can_create(node) ? node.handle as dir_handle : undefined,
        graph: { nodes: visible_entries(node.children || []).filter(child => child.name !== ".jazu-desktop.json").map(child => ({
            id: `file:${child.path}`, name: child.name, link: `file://${child.path}`, kind: child.kind === "dir" ? "folder" : "file", info: child.info,
        })), edges: [] } }
}
export async function preview_file(path: string): Promise<Blob | null> {
    const mime = mime_from_name(path)
    if (!/^image\/(png|jpeg|webp|gif|avif)$/.test(mime)) return null
    const node = await resolve(path)
    if (!node || !can_read(node) || !node.handle) return null
    const file = await (node.handle as import("../../fs/opfs.ts").file_handle).getFile()
    return file.size < 20e6 ? file : null
}
