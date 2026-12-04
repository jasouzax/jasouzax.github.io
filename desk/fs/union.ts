/* A deterministic union preserves server ownership; ambiguous writes require selecting a computer in Computes. */
import type { dir_handle, file_handle } from "./opfs.ts"
type Entry = dir_handle | file_handle
const missing = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError"
const conflict = () => new DOMException("Several servers own this path. Select its computer in Computes to change it.", "InvalidModificationError")
export function union_directory(name: string, sources: () => dir_handle[]): dir_handle {
    const find = async (child: string): Promise<Entry[]> => {
        const matches: Entry[] = []
        for (const source of sources()) {
            let found: Entry | undefined
            for await (const entry of source.values()) if (entry.name === child) { found = entry; break }
            if (found) matches.push(found)
        }
        return matches
    }
    const entry = (child: string, matches: Entry[]): Entry => {
        if (matches.every(item => item.kind === "directory")) return union_directory(child, () => matches as dir_handle[])
        if (matches.some(item => item.kind !== "file")) throw conflict()
        const primary = matches[0] as file_handle
        return { kind: "file", name: child, getFile: () => primary.getFile(), createWritable: async (...args) => { if (matches.length !== 1) throw conflict(); if (!primary.createWritable) throw new DOMException("Read-only file", "NotAllowedError"); return primary.createWritable(...args) } }
    }
    const directory: dir_handle = {
        kind: "directory", name,
        async *values() {
            const children = new Map<string, Entry[]>()
            for (const source of sources()) for await (const child of source.values()) { const list = children.get(child.name) ?? []; list.push(child); children.set(child.name, list) }
            for (const [name, matches] of [...children].sort(([a], [b]) => a.localeCompare(b))) yield entry(name, matches)
        },
        async getFileHandle(child, options) {
            const matches = await find(child)
            if (matches.length) { const result = entry(child, matches); if (result.kind !== "file") throw new DOMException("Not a file", "TypeMismatchError"); return result }
            if (!options?.create || !sources().length) throw new DOMException("Not found", "NotFoundError")
            return sources()[0].getFileHandle(child, options)
        },
        async getDirectoryHandle(child, options) {
            const matches = await find(child)
            if (matches.length) { const result = entry(child, matches); if (result.kind !== "directory") throw new DOMException("Not a directory", "TypeMismatchError"); return result }
            if (!options?.create || !sources().length) throw new DOMException("Not found", "NotFoundError")
            return sources()[0].getDirectoryHandle(child, options)
        },
        async removeEntry(child, options) {
            const owners: dir_handle[] = []
            for (const source of sources()) { try { await source.getDirectoryHandle(child); owners.push(source) } catch (error) { if ((error as DOMException).name === "TypeMismatchError") { await source.getFileHandle(child); owners.push(source) } else if (!missing(error)) throw error } }
            if (owners.length > 1) throw conflict()
            if (!owners.length) throw new DOMException("Not found", "NotFoundError")
            await owners[0].removeEntry(child, options)
        },
    }
    return directory
}
