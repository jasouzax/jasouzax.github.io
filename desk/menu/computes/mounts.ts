/* Revocable filesystem views and nested mount overlays shared by virtual computers. */
import { named_directory } from "../../fs/memory.ts"
import type { dir_handle, file_handle } from "../../fs/opfs.ts"
/** One safe media-directory component; display names retain spaces and Unicode. */
export function default_mount_point(name: string): string {
    const segment = name.normalize("NFC").trim().replace(/[\\/\0-\x1f\x7f]/g, "_")
    return "/media/" + (!segment || segment === "." || segment === ".." ? "Filesystem" : segment)
}
export function mount_path(value: string): string {
    if (!value.startsWith("/") || /[\\\0]/.test(value) || value.split("/").some(part => part === "." || part === "..")) throw new Error("Use an absolute mount point such as /media/Drive or /mnt/shared")
    const normalized = "/" + value.split("/").filter(Boolean).join("/")
    return normalized
}
export function connected_directory(name: string, resolve: () => Promise<dir_handle>): dir_handle {
    let connection: dir_handle | undefined
    const current = async () => {
        const next = await resolve()
        if (connection && connection !== next) throw new DOMException("Connection changed", "NotAllowedError")
        connection = next; return next
    }
    const child = (handle: dir_handle) => connected_directory(handle.name, async () => { await current(); return handle })
    return { kind: "directory", name,
        async *values() { for await (const entry of (await current()).values()) { await current(); yield entry.kind === "directory" ? child(entry) : await file(entry.name) } },
        getDirectoryHandle: async (name, options) => child(await (await current()).getDirectoryHandle(name, options)),
        getFileHandle: async (name, options) => { await (await current()).getFileHandle(name, options); return file(name) },
        removeEntry: async (name, options) => (await current()).removeEntry(name, options),
    }
    async function file(name: string): Promise<file_handle> {
        return { kind: "file", name, getFile: async () => (await (await current()).getFileHandle(name)).getFile(), createWritable: async options => {
            const handle = await (await current()).getFileHandle(name)
            if (!handle.createWritable) throw new DOMException("Read only", "NotAllowedError")
            const writer = await handle.createWritable(options)
            return { write: async data => { await current(); await writer.write(data) }, close: async () => { await current(); await writer.close() }, abort: async () => { await writer.abort?.() } }
        } }
    }
}
export function mount_overlay(name: string, base: () => Promise<dir_handle>, mounts: Map<string, dir_handle>, volatile = false): dir_handle {
    const children = () => [...new Set([...mounts.keys()].map(path => path.split("/")[0]))]
    const child = (name: string) => mounts.has(name) ? named_directory(name, mounts.get(name)!) : mount_overlay(name, async () => (await base()).getDirectoryHandle(name, { create: true }), new Map([...mounts].filter(([path]) => path.startsWith(name + "/")).map(([path, handle]) => [path.slice(name.length + 1), handle])), volatile)
    return { kind: "directory", name, volatile,
        async *values() { try { for await (const entry of (await base()).values()) if (!children().includes(entry.name)) yield entry } catch (error) { if ((error as DOMException).name !== "NotFoundError") throw error }; for (const name of children()) yield child(name) },
        getDirectoryHandle: async (name, options) => children().includes(name) ? child(name) : (await base()).getDirectoryHandle(name, options),
        getFileHandle: async (name, options) => { if (children().includes(name)) throw new DOMException("Mount point", "TypeMismatchError"); return (await base()).getFileHandle(name, options) },
        removeEntry: async (name, options) => { if (children().includes(name)) throw new DOMException("Unmount this filesystem first", "NoModificationAllowedError"); await (await base()).removeEntry(name, options) },
    }
}
