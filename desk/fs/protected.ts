/* Confidential project directories expose their names but never a backing code store or root bypass. */
import type { dir_handle, fs_node } from "./opfs.ts"
import { memory_directory, type memory_handle } from "./memory.ts"

export function protected_directory(name: string): dir_handle {
    const deny = async (): Promise<never> => { throw new DOMException("Confidential project", "NotAllowedError") }
    return { kind: "directory", name, async *values() { await deny() }, getFileHandle: deny, getDirectoryHandle: deny, removeEntry: deny, queryPermission: async () => "denied", requestPermission: async () => "denied" }
}

export function protect_projects(root: fs_node, ids: string[]): void {
    for (const id of ids) {
        if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) continue
        let parent = root
        for (const name of ["srv", "projects", id]) {
            let node = parent.children?.find(child => child.name === name)
            if (!node) {
                node = { name, path: `${parent.path === "/" ? "" : parent.path}/${name}`, kind: "dir", info: "", parent, children: [], handle: memory_directory(name), writable: false }
                parent.children ??= []; parent.children.push(node)
                ;(parent.handle as memory_handle)?.mount?.(name, node.handle as dir_handle)
            }
            parent = node
        }
        parent.handle = protected_directory(id); parent.children = []; parent.protected = true
        parent.readable = parent.content_readable = parent.write_allowed = parent.writable = false
        ;(parent.parent?.handle as memory_handle)?.mount?.(id, parent.handle as dir_handle)
    }
}
