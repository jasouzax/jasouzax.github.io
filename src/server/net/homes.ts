/* Confidential client homes. Only the authenticated Work transport supplies identity, never a browser path. */
import { mkdir, readFile, writeFile, readdir, lstat, rm, stat, statfs } from "node:fs/promises"
import { join, resolve } from "node:path"
import { Fs_Error, handle_fs } from "../../../shared/host/fs.ts"
import type { Fs_Request, Fs_Result } from "../../../shared/protocol/wire.ts"
import { from_base64 } from "../../../shared/protocol/codec.ts"

const queues = new Map<string, Promise<unknown>>()
const key_pattern = /^[a-f0-9]{64}$/
export const home_username = /^[a-z0-9_-]{1,32}_[a-f0-9]{10}$/
const quota = 128 * 1024 * 1024, file_limit = 32 * 1024 * 1024
type Home = { key: string, username: string }
async function serialized<T>(key: string, action: () => Promise<T>): Promise<T> {
    const prior = queues.get(key) ?? Promise.resolve()
    const next = prior.catch(() => {}).then(action); queues.set(key, next)
    try { return await next } finally { if (queues.get(key) === next) queues.delete(key) }
}
async function usage(root: string): Promise<number> {
    let size = 0, count = 0
    async function visit(path: string): Promise<void> {
        for (const entry of await readdir(path, { withFileTypes: true })) {
            if (++count > 10000) throw new Fs_Error("EFBIG", "Client home has too many entries")
            const full = join(path, entry.name), info = await lstat(full)
            if (info.isDirectory()) await visit(full)
            else size += info.size
        }
    }
    await visit(root); return size
}
export async function client_home(base: string, home: Home, operation: Fs_Request | "erase"): Promise<Fs_Result | { erased: true }> {
    if (!key_pattern.test(home.key) || !home_username.test(home.username)) throw new Fs_Error("EINVAL", "Invalid client identity")
    base = resolve(base)
    return serialized(base, async () => {
        const directory = join(base, home.key), root = join(directory, "home")
        const deleted = join(base, ".deleted", home.key)
        if (operation === "erase") {
            await mkdir(join(base, ".deleted"), { recursive: true, mode: 0o700 })
            await writeFile(deleted, "", { mode: 0o600 })
            await rm(directory, { recursive: true, force: true }); return { erased: true }
        }
        if (await stat(deleted).then(() => true, () => false)) throw new Fs_Error("EACCES", "This client home was deleted")
        await mkdir(base, { recursive: true, mode: 0o700 })
        // Labels may survive email changes; two active homes never claim the same logical location.
        for (const entry of await readdir(base)) if (entry !== home.key && key_pattern.test(entry)) {
            const record = await readFile(join(base, entry, "identity.json"), "utf8").then(JSON.parse, () => null) as Home | null
            if (record?.username === home.username) throw new Fs_Error("EACCES", "Client home deletion is pending")
        }
        await mkdir(root, { recursive: true, mode: 0o700 })
        const record = await readFile(join(directory, "identity.json"), "utf8").then(JSON.parse, () => null) as Home | null
        if (record && (record.key !== home.key || record.username !== home.username)) throw new Fs_Error("EACCES", "Client home identity mismatch")
        if (!record) await writeFile(join(directory, "identity.json"), JSON.stringify(home), { flag: "wx", mode: 0o600 })
        if (!operation || typeof operation !== "object" || !["stat", "list", "read", "write", "mkdir", "remove", "rename", "copy"].includes(operation.op)) throw new Fs_Error("EINVAL", "Invalid filesystem operation")
        const native = (value: unknown): string => {
            if (typeof value !== "string" || !value.startsWith("/") || value.length > 2048 || /[\\\0:<>"|?*]/.test(value) || value.split("/").some(part => part === "." || part === ".." || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9]|conin\$|conout\$)(?:\.|$)/i.test(part))) throw new Fs_Error("EACCES", "Invalid client path")
            return resolve(root, `.${value}`)
        }
        const path = native(operation.path)
        if (path === root && ["remove", "rename", "write", "copy"].includes(operation.op)) throw new Fs_Error("EACCES", "The client home is managed")
        const request = { ...operation, path, ...("to" in operation ? { to: native(operation.to) } : {}) } as Fs_Request
        if ("to" in request && request.to === root) throw new Fs_Error("EACCES", "The client home is managed")
        if (operation.op === "write" || operation.op === "mkdir") {
            const space = await statfs(root)
            if (space.bavail * space.bsize < 256 * 1024 * 1024 + file_limit) throw new Fs_Error("EFBIG", "Client server storage is full")
        }
        if (operation.op === "write") {
            const bytes = from_base64(operation.data).byteLength
            if (!Number.isSafeInteger(operation.offset) || operation.offset < 0 || operation.offset + bytes > file_limit) throw new Fs_Error("EFBIG", "Client files are limited to 32 MiB")
            const previous = await stat(path).then(info => info.size, () => 0)
            if (await usage(root) + Math.max(previous, operation.offset + bytes) - previous > quota) throw new Fs_Error("EFBIG", "Client home exceeds 128 MiB")
        } else if (operation.op === "copy") {
            // Copy is optional in FSA and could recursively duplicate a complete home before accounting.
            throw new Fs_Error("EACCES", "Copy client files through the file manager")
        } else if (operation.op === "mkdir" && await usage(root) > quota) throw new Fs_Error("EFBIG", "Client home exceeds 128 MiB")
        return handle_fs(root, request)
    })
}

