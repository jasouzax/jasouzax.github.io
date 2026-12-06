/** Public bytes are fetched lazily and verified. Root writes affect only this in-memory imitation. */
import { public_files, type Public_Files, type Public_File } from "../../shared/content/public_files.ts"
import type { file_handle, dir_handle } from "./opfs.ts"
import type { memory_handle } from "./memory.ts"

async function bytes(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer>> {
    if (!response.ok || !response.body) throw new Error("Published files unavailable")
    if (Number(response.headers.get("content-length")) > limit) { await response.body.cancel(); throw new Error("Published response is too large") }
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let size = 0
    try {
        for (;;) {
            const chunk = await reader.read()
            if (chunk.done) break
            size += chunk.value.length
            if (size > limit) { await reader.cancel(); throw new Error("Published response is too large") }
            chunks.push(chunk.value)
        }
        const result = new Uint8Array(size)
        let offset = 0
        for (const chunk of chunks) { result.set(chunk, offset); offset += chunk.length }
        return result
    } finally { reader.releaseLock() }
}

export async function load_public_files(): Promise<Public_Files> {
    const response = await fetch("/assets/fs/public.json", { credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(5000) })
    return public_files(JSON.parse(new TextDecoder().decode(await bytes(response, 2 * 1024 * 1024))))
}

export function published_file(entry: Public_File, fetcher: typeof fetch = fetch): file_handle {
    const name = entry.path.split("/").pop()!
    let pending: Promise<Blob> | undefined, overlay: Blob | undefined, modified = 0, loaded = false
    const read = async () => {
        if (entry.size > 128 * 1024 * 1024) throw new Error("Published file exceeds the browser read limit")
        const url = entry.path.split("/").map(encodeURIComponent).join("/")
        const response = await fetcher(url, { credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000) })
        const data = await bytes(response, entry.size)
        const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", data))].map(byte => byte.toString(16).padStart(2, "0")).join("")
        if (data.length !== entry.size || digest !== entry.sha256) throw new Error("Published file integrity mismatch")
        loaded = true
        return new Blob([data], { type: response.headers.get("content-type")?.split(";")[0].trim() ?? "" })
    }
    return { kind: "file", name,
        get metadata() { return { size: overlay?.size ?? entry.size, preview: loaded || overlay !== undefined } },
        async getFile() {
            const blob = overlay ?? await (pending ??= read().catch(error => { pending = undefined; throw error }))
            return new File([blob], name, { type: blob.type, lastModified: modified })
        },
        async createWritable() {
            let next: Blob | undefined
            return { async write(value) { next = typeof value === "string" ? new Blob([value]) : value }, async close() { if (next) { overlay = next; modified = Date.now() } } }
        },
    }
}

export async function mount_public_files(root: dir_handle, value: Public_Files): Promise<void> {
    const manifest = public_files(value)
    if (typeof (root as memory_handle).mount !== "function") throw new Error("Public files require the shared virtual filesystem")
    const directories = new Map<string, dir_handle>([["", root]])
    for (const path of ["/srv", ...manifest.directories].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))) {
        const parent = path.slice(0, path.lastIndexOf("/")), name = path.split("/").pop()!
        const handle = await directories.get(parent)!.getDirectoryHandle(name, { create: true })
        if (!("mount" in handle)) throw new Error("Public files require the shared virtual filesystem")
        directories.set(path, handle)
    }
    for (const file of manifest.files) {
        const parent = directories.get(file.path.slice(0, file.path.lastIndexOf("/"))) as memory_handle
        parent.mount(file.path.split("/").pop()!, published_file(file))
    }
}
