/* Discover existing namespaces before uploads; code updates must never replay namespace creation. */
import { createHash } from "node:crypto"
export type Object_Migration = { old_tag?: string, new_tag: string, new_sqlite_classes: string[] }
const classes = ["Realtime_Hub", "Server_Hub", "Api_Live"]
export async function inspect_object_migrations(account: string, worker: string, token: string, request: typeof fetch = fetch): Promise<Object_Migration | null> {
    if (!/^[a-f0-9]{32}$/i.test(account) || !/^[a-zA-Z0-9_-]+$/.test(worker) || !token) throw new Error("Invalid Durable Object inspection inputs")
    const list = async (resource: string): Promise<any[]> => {
        const values: any[] = [], visited = new Set<string>(); let cursor = "", page = 1
        for (;;) {
            const query = new URLSearchParams({ per_page: "100", page: String(page), ...(cursor ? { cursor } : {}) })
            const response = await request(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/${resource}?${query}`, { headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(15000) })
            let data: { success?: boolean, result?: any[], result_info?: { total_pages?: number, cursor?: string, cursors?: { after?: string } } }
            try { data = await response.json() } catch { throw new Error(`Cannot read Durable Object metadata (${response.status}); no migration was generated`) }
            if (!response.ok || data.success !== true || !Array.isArray(data.result)) throw new Error(`Cannot inspect existing Durable Object namespaces (${response.status}); no migration was generated`)
            values.push(...data.result)
            const next = data.result_info?.cursors?.after || data.result_info?.cursor || ""
            if (next) { if (visited.has(next) || visited.size >= 100) throw new Error("Durable Object pagination did not converge"); visited.add(next); cursor = next }
            else if (page < (data.result_info?.total_pages ?? 1)) page++
            else return values
        }
    }
    const [scripts, namespaces] = await Promise.all([list("scripts"), list("durable_objects/namespaces")])
    const script = scripts.find(item => item.id === worker)
    const existing = namespaces.filter(item => item.script === worker)
    const missing = classes.filter(name => !existing.some(item => item.class === name))
    if (!missing.length) return null
    if (!script && existing.length) throw new Error("Existing namespaces have no matching Worker; restore their original state before deployment")
    const old_tag = script?.migration_tag
    if (existing.length && (typeof old_tag !== "string" || !old_tag)) throw new Error("Cannot determine the existing Durable Object migration tag; no migration was generated")
    const new_tag = old_tag ? `jazu-${createHash("sha256").update(JSON.stringify({ old_tag, missing })).digest("hex").slice(0, 20)}` : "server-v1"
    return { ...(old_tag ? { old_tag } : {}), new_tag, new_sqlite_classes: missing }
}
