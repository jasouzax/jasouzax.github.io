/** All map files share guarded writes; directory maps additionally encode portable node IDs. */
import { directory_storage } from "./directory_storage.ts"
import { resolve_account_home, account_identity } from "../../fs/account.ts"
import { home_directory } from "../../fs/home.ts"
import { resolve } from "../../fs/vfs.ts"
import { fs_root, type dir_handle } from "../../fs/opfs.ts"
import { can_create } from "../../fs/permissions.ts"
import { directory_document, checked_document } from "./directory_document.ts"
import { empty_document, type Map_Document } from "./document.ts"
// Preview reads share account resolution; concurrent requests must not supersede each other.
let pending_home: ReturnType<typeof resolve_account_home> | undefined
const account_home = () => pending_home ||= resolve_account_home().finally(() => { pending_home = undefined })
export type Map_Storage = { readonly: boolean, readonly account: string, readonly exists?: boolean, read(): Promise<Map_Document>, serialize(value: Map_Document): string, write(value: Map_Document): Promise<void> }
export async function map_storage(key: string, directory?: dir_handle, shared?: string, path?: string, directory_readonly = false): Promise<Map_Storage> {
    const identity = account_identity(), cache = `jazu:map:v2:${identity.email}:${key}`
    let readonly = directory_readonly, name = ".jazu-desktop.json", session: ReturnType<typeof directory_storage> | undefined, missing = false
    const virtual_directory = !!directory?.volatile && !shared
    if (virtual_directory) { directory = undefined; readonly = false }
    if (shared) {
        if (!/^\/(?!\/)/.test(shared) || shared.split("/").some(part => part === ".." || part === ".")) throw new Error("Use an absolute shared map storage path")
        const root = fs_root(), root_handle = root?.handle, node = await resolve(shared.slice(0, shared.lastIndexOf("/")) || "/")
        if (root !== fs_root() || root_handle !== fs_root()?.handle) throw new Error("Computer changed; reopen this map")
        directory = node?.handle as dir_handle | undefined; readonly ||= !can_create(node)
        if (!directory) throw new Error("Shared map storage is unavailable")
        name = shared.slice(shared.lastIndexOf("/") + 1); path = undefined
    }
    if (directory) session = directory_storage(directory, path, name)
    else if (path !== undefined && !virtual_directory) readonly = true
    const check_account = () => { if (account_identity().email !== identity.email) throw new Error("Account changed; reopen this map") }
    async function open(create: boolean) {
        if (session) return session
        check_account()
        let account = await account_home()
        if (account === undefined) account = await account_home()
        if (account === undefined) throw new Error("Account changed; reopen this map")
        const home = account || await home_directory()
        readonly ||= !home.writable
        let handle = home.handle
        check_account()
        handle = await handle.getDirectoryHandle(".jazu", { create }); handle = await handle.getDirectoryHandle("maps", { create })
        const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity.email + ":" + key))
        name = [...new Uint8Array(bytes)].map(n => n.toString(16).padStart(2, "0")).join("") + ".json"
        return session = directory_storage(handle, path, name)
    }
    return {
        account: identity.email,
        get readonly() { return readonly }, get exists() { return session?.exists || false },
        serialize: value => JSON.stringify(path === undefined ? checked_document(value) : directory_document(value, path, true)),
        async read() {
            if (readonly && path !== undefined && !directory && !virtual_directory) return empty_document()
            check_account()
            try { const value = await (await open(false)).read(); check_account(); return value }
            catch (error) { check_account(); if (!session && (error as DOMException).name === "NotFoundError") { missing = true; return empty_document() }; throw error }
        },
        async write(value) {
            if (readonly) throw new Error("Map storage is read only")
            check_account()
            const target = await open(true)
            if (missing) { await target.read(); if (target.exists) throw new Error("The map changed elsewhere; reopen it before editing"); missing = false }
            await target.write(value)
            if (!directory && !shared) try { localStorage.setItem(cache, JSON.stringify(value)) } catch { /* file is authoritative */ }
        },
    }
}
