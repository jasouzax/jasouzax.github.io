/** Read-only browsing, optimistic conflict checks and immutable backups for explicit edits. */
import type { dir_handle, file_handle } from "../../fs/opfs.ts"
import { empty_document, type Map_Document } from "./document.ts"
import { directory_document, checked_document } from "./directory_document.ts"
let writes: Promise<void> = Promise.resolve()
const missing = (error: unknown) => (error as { name?: string })?.name === "NotFoundError"
export function directory_storage(directory: dir_handle, path?: string, name = ".jazu-desktop.json") {
    const decode = (value: unknown) => path === undefined ? checked_document(value) : directory_document(value, path)
    const encode = (value: Map_Document) => JSON.stringify(path === undefined ? checked_document(value) : directory_document(value, path, true))
    let baseline: string | null = null, ready = false, created_empty = false
    async function read_raw(): Promise<string | null> {
        try {
            const file = await (await directory.getFileHandle(name)).getFile()
            if (file.size > 20e6) throw new Error("Map layout is too large; the existing file has been preserved")
            return await file.text()
        } catch (error) { if (missing(error)) return null; throw error }
    }
    async function put(handle: file_handle, value: string): Promise<void> {
        if (!handle.createWritable) throw new Error("Map storage is read only")
        const writer = await handle.createWritable({ mode: "exclusive" })
        try { await writer.write(value); await writer.close() }
        catch (error) { await writer.abort?.().catch(() => {}); throw error }
    }
    return {
        get exists() { return ready && baseline !== null },
        async read(): Promise<Map_Document> {
            ready = false
            const raw = await read_raw()
            const document = raw === null ? empty_document() : decode(JSON.parse(raw))
            baseline = raw; ready = true
            return document
        },
        async write(value: Map_Document): Promise<void> {
            if (!ready) throw new Error("Reload the map before saving; the existing file has been preserved")
            const serialized = encode(value)
            if (new TextEncoder().encode(serialized).byteLength > 20e6) throw new Error("Map storage is full")
            const save = async () => {
                if (await read_raw() !== baseline) throw new Error("The map changed elsewhere. Reopen it before editing; the existing file has been preserved")
                if (baseline !== null && !created_empty) {
                    if (serialized === encode(decode(JSON.parse(baseline)))) return
                    const backups = await directory.getDirectoryHandle(name === ".jazu-desktop.json" ? ".jazu-desktop.backups" : `.${name}.backups`, { create: true })
                    await put(await backups.getFileHandle(`${Date.now()}-${crypto.randomUUID()}.json`, { create: true }), baseline)
                }
                // Recheck after backup I/O too. Never replace an intervening external edit.
                if (await read_raw() !== baseline) throw new Error("The map changed elsewhere; the existing file has been preserved")
                const handle = await directory.getFileHandle(name, { create: true })
                if (!handle.createWritable) throw new Error("Map storage is read only")
                let writer: Awaited<ReturnType<NonNullable<file_handle["createWritable"]>>> | undefined
                try {
                    writer = await handle.createWritable({ mode: "exclusive" })
                    const current = await read_raw()
                    // Creating a new file makes it empty until its first writer commits.
                    if (current !== baseline && !(baseline === null && current === "")) throw new Error("The map changed while opening its writer; the existing file has been preserved")
                    await writer.write(serialized); await writer.close()
                    baseline = serialized; created_empty = false
                } catch (error) {
                    await writer?.abort?.().catch(() => {})
                    try { if (baseline === null && await read_raw() === "") { baseline = ""; created_empty = true } } catch { /* Unknown provider state stays blocked by the next conflict check. */ }
                    throw error
                }
            }
            const operation = writes.then(() => typeof navigator !== "undefined" && navigator.locks ? navigator.locks.request("jazu:directory-map-write", save) : save())
            writes = operation.catch(() => {})
            await operation
        },
    }
}
