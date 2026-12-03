/** Layout files follow the account's existing browser/Drive home or an explicit writable shared path. */
import { resolve_account_home, account_identity } from "../../fs/account.ts"
import { home_directory } from "../../fs/home.ts"
import { resolve } from "../../fs/vfs.ts"
import { can_create } from "../../fs/permissions.ts"
import type { dir_handle, file_handle } from "../../fs/opfs.ts"
import { read_document, empty_document, type Map_Document } from "./document.ts"
export type Map_Storage = { readonly: boolean, read(): Promise<Map_Document>, write(value: Map_Document): Promise<void> }
export async function map_storage(key: string, directory?: dir_handle, shared?: string): Promise<Map_Storage> {
    const identity = account_identity(), cache = `jazu:map:v2:${identity.email}:${key}`
    let readonly = false
    if (shared) { try { readonly = !can_create(await resolve(shared.slice(0, shared.lastIndexOf("/")) || "/")) } catch { readonly = true } }
    let file: file_handle | undefined
    const target = async (create: boolean): Promise<file_handle> => {
        if (file && !shared) return file
        if (shared) {
            if (!/^\/(?!\/)/.test(shared) || shared.split("/").some(part => part === ".." || part === ".")) throw new Error("Use an absolute shared map storage path")
            const node = await resolve(shared.slice(0, shared.lastIndexOf("/")) || "/")
            if (!node?.handle || (create && !can_create(node))) throw new Error("Shared map storage is read only; connect its server filesystem to edit")
            file = await (node.handle as dir_handle).getFileHandle(shared.slice(shared.lastIndexOf("/") + 1), { create })
        } else if (directory) file = await directory.getFileHandle(".jazu-desktop.json", { create })
        else {
            const account = await resolve_account_home()
            if (account === undefined) throw new Error("Account changed; reopen this map")
            let handle = account ? account.handle : (await home_directory()).handle
            handle = await handle.getDirectoryHandle(".jazu", { create }); handle = await handle.getDirectoryHandle("maps", { create })
            const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity.email + ":" + key))
            const name = [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, "0")).join("") + ".json"
            file = await handle.getFileHandle(name, { create })
        }
        return file
    }
    return {
        readonly,
        async read() {
            try { const resource = await (await target(false)).getFile(); if (resource.size <= 20e6) return read_document(JSON.parse(await resource.text())) } catch { /* fresh or unavailable provider: retain the account-scoped cache */ }
            if (shared) return empty_document()
            try { return read_document(JSON.parse(localStorage.getItem(cache) || "null")) } catch { return empty_document() }
        },
        async write(value) {
            if (readonly) throw new Error("Shared map storage is read only")
            if (account_identity().email !== identity.email) throw new Error("Account changed; reopen this map")
            const serialized = JSON.stringify(value)
            if (serialized.length > 20e6) throw new Error("Map storage is full")
            if (!shared) try { localStorage.setItem(cache, serialized) } catch { /* file provider remains authoritative for large image decorations */ }
            try {
                const handle = await target(true)
                if (!handle.createWritable) throw new Error("Map storage is read only")
                const writer = await handle.createWritable(); await writer.write(serialized); await writer.close()
            } catch (error) { if (shared || directory || account_identity().email) throw error }
        },
    }
}
