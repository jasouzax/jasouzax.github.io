/* Owner-scoped connections pin files and terminals to a node independently of the selected desk. */
import { Server_Link, Fs_Error, type Link_Options } from "./link.ts"
import { remote_directory } from "./fs.ts"
import { memory_directory } from "../fs/memory.ts"
import { union_directory } from "../fs/union.ts"
import type { dir_handle } from "../fs/opfs.ts"
import { node_id } from "../../shared/protocol/nodes.ts"
export type Network_Node = { id: string, roles: string[], online: boolean, platform?: string, mounts_revision?: string }

export class Node_Network {
    readonly net = memory_directory("net")
    readonly srv = memory_directory("srv")
    readonly home: dir_handle
    readonly #links = new Map<string, Server_Link>()
    readonly #nodes = new Map<string, Network_Node>()
    readonly #mounts = new Map<string, { revision?: string, paths: Record<string, string> }>()
    #closed = false
    readonly #abort = new AbortController()
    readonly #connecting = new Map<string, Promise<Server_Link>>()
    constructor(private options: Link_Options, private request: typeof fetch = fetch) {
        this.home = union_directory("home", () => [...this.#nodes.values()].sort((a, b) => a.id.localeCompare(b.id)).filter(node => node.roles.includes("repo")).map(node => {
            const root = memory_directory("home")
            for (const [path, native] of Object.entries(this.#mounts.get(node.id)?.paths ?? {})) if (/^\/home\/[a-z0-9_-]{1,32}_[a-f0-9]{10}$/.test(path)) root.mount(path.slice("/home/".length), remote_directory({ fs: async (request, timeout) => (await this.connect(node.id)).fs(request, timeout) }, native) as dir_handle)
            return root
        }))
        this.srv.mount("projects", union_directory("projects", () => [...this.#nodes.values()].sort((a, b) => a.id.localeCompare(b.id)).filter(node => node.roles.includes("repo")).map(node => {
            const root = memory_directory("projects")
            for (const [path, native] of Object.entries(this.#mounts.get(node.id)?.paths ?? {})) if (path.startsWith("/srv/projects/")) root.mount(path.slice("/srv/projects/".length), remote_directory({ fs: async (request, timeout) => (await this.connect(node.id)).fs(request, timeout) }, native) as dir_handle)
            return root
        })))
    }
    list(): Network_Node[] { return [...this.#nodes.values()].sort((a, b) => a.id.localeCompare(b.id)) }
    async update(nodes: Network_Node[]): Promise<void> {
        if (this.#closed) return
        const alive = new Set(nodes.filter(node => node_id(node.id)).map(node => node.id))
        for (const node of this.#nodes.values()) if (!alive.has(node.id)) { node.online = false; this.#links.get(node.id)?.close() }
        for (const node of nodes) {
            if (!node_id(node.id)) continue
            this.#nodes.set(node.id, node)
            this.net.mount(node.id, remote_directory({ fs: async (request, timeout) => (await this.connect(node.id)).fs(request, timeout) }, "/") as dir_handle)
            if (node.online && node.mounts_revision && this.#mounts.get(node.id)?.revision !== node.mounts_revision) {
                const response = await this.request(`/api/_/server/nodes/${node.id}`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.any([this.#abort.signal, AbortSignal.timeout(15000)]) })
                if (!response.ok) continue
                const data = await response.json() as { mounts?: Record<string, string> }
                if (!this.#closed && this.#nodes.get(node.id)?.mounts_revision === node.mounts_revision && data.mounts && typeof data.mounts === "object" && !Array.isArray(data.mounts)) this.#mounts.set(node.id, { revision: node.mounts_revision, paths: data.mounts })
            }
        }
    }
    async connect(id: string): Promise<Server_Link> {
        if (this.#closed || !this.#nodes.get(id)?.online) throw new Fs_Error("OFFLINE", `Server ${id} is offline`)
        const pending = this.#connecting.get(id)
        if (pending) return pending
        let link = this.#links.get(id)
        if (!link) { const url = new URL(this.options.url); url.searchParams.set("node", id); link = new Server_Link({ ...this.options, url: url.href }); this.#links.set(id, link) }
        if (link.connected && link.online) return link
        const current = link
        const ready = new Promise<Server_Link>((resolve, reject) => {
            let release = () => {}, finished = false
            const finish = (error?: Error) => { if (finished) return; finished = true; clearTimeout(timer); release(); this.#abort.signal.removeEventListener("abort", aborted); error ? reject(error) : resolve(current) }
            const aborted = () => finish(new Fs_Error("OFFLINE", "The owner network was closed"))
            const timer = setTimeout(() => { current.close(); finish(new Fs_Error("TIMEOUT", `Server ${id} did not connect`)) }, 15000)
            this.#abort.signal.addEventListener("abort", aborted, { once: true })
            release = current.on_state(() => { if (current.connected) current.online ? finish() : finish(new Fs_Error("OFFLINE", `Server ${id} is offline`)) })
            current.open()
        }).finally(() => this.#connecting.delete(id))
        this.#connecting.set(id, ready)
        return ready
    }

    root(native: dir_handle): dir_handle {
        const virtual = new Map<string, dir_handle>([["net", this.net], ["srv", this.srv], ["home", this.home]])
        return { kind: "directory", name: native.name,
            async *values() { for await (const entry of native.values()) if (!virtual.has(entry.name)) yield entry; yield* virtual.values() },
            getDirectoryHandle: (name, options) => virtual.has(name) ? Promise.resolve(virtual.get(name)!) : native.getDirectoryHandle(name, options),
            getFileHandle: (name, options) => virtual.has(name) ? Promise.reject(new DOMException("Not a file", "TypeMismatchError")) : native.getFileHandle(name, options),
            removeEntry: (name, options) => virtual.has(name) ? Promise.reject(new DOMException("Managed network directory", "NotAllowedError")) : native.removeEntry(name, options),
        }
    }
    close(): void { this.#closed = true; this.#abort.abort(); for (const link of this.#links.values()) link.close(); this.#links.clear() }
}
