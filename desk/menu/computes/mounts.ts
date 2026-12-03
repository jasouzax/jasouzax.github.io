/* Revocable filesystem views and nested mount overlays shared by virtual computers. */
import type { dir_handle, file_handle } from "../../fs/opfs.ts"
export function mount_path(value: string): string {
    if (!value.startsWith("/") || value === "/" || /[\\\0]/.test(value) || value.split("/").some(part => part === "." || part === "..")) throw new Error("Use an absolute mount point such as /mnt or /mnt/shared")
    const normalized = "/" + value.split("/").filter(Boolean).join("/")
    if (normalized === "/") throw new Error("Choose a mount point below the root")
    return normalized
}
export function connected_directory(name: string, resolve: () => Promise<dir_handle>): dir_handle {
    return { kind: "directory", name,
        async *values() { for await (const child of (await resolve()).values()) yield child.kind === "directory" ? connected_directory(child.name, async () => (await resolve()).getDirectoryHandle(child.name)) : await file(child.name) },
        getDirectoryHandle: async (name, options) => { await (await resolve()).getDirectoryHandle(name, options); return connected_directory(name, async () => (await resolve()).getDirectoryHandle(name)) },
        getFileHandle: async (name, options) => { await (await resolve()).getFileHandle(name, options); return file(name) },
        removeEntry: async (name, options) => (await resolve()).removeEntry(name, options),
    }
    async function file(name: string): Promise<file_handle> {
        return { kind: "file", name, getFile: async () => (await (await resolve()).getFileHandle(name)).getFile(), createWritable: async () => {
            const connection = await resolve(), handle = await connection.getFileHandle(name)
            if (!handle.createWritable) throw new DOMException("Read only", "NotAllowedError")
            const writer = await handle.createWritable()
            const current = async () => { if (await resolve() !== connection) throw new DOMException("Connection changed", "NotAllowedError") }
            return { write: async data => { await current(); await writer.write(data) }, close: async () => { await current(); await writer.close() } }
        } }
    }
}
export function mount_overlay(name: string, base: () => Promise<dir_handle>, mounts: Map<string, dir_handle>): dir_handle {
    const children = () => [...new Set([...mounts.keys()].map(path => path.split("/")[0]))]
    const child = (name: string) => mounts.get(name) || mount_overlay(name, async () => (await base()).getDirectoryHandle(name, { create: true }), new Map([...mounts].filter(([path]) => path.startsWith(name + "/")).map(([path, handle]) => [path.slice(name.length + 1), handle])))
    return { kind: "directory", name,
        async *values() { try { for await (const entry of (await base()).values()) if (!children().includes(entry.name)) yield entry } catch (error) { if ((error as DOMException).name !== "NotFoundError") throw error }; for (const name of children()) yield child(name) },
        getDirectoryHandle: async (name, options) => children().includes(name) ? child(name) : (await base()).getDirectoryHandle(name, options),
        getFileHandle: async (name, options) => { if (children().includes(name)) throw new DOMException("Mount point", "TypeMismatchError"); return (await base()).getFileHandle(name, options) },
        removeEntry: async (name, options) => { if (children().includes(name)) throw new DOMException("Unmount this filesystem first", "NoModificationAllowedError"); await (await base()).removeEntry(name, options) },
    }
}
