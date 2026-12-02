/* Public catalog publication uses only the selected Worker's isolated KV binding. Credentials stay in request headers. */
import { valid_subdomain_id } from "../content/ids.ts"
import { read_public_repository, type Public_Repository_Catalog } from "../content/repo/catalog.ts"
export type Repository_Publication = { written: number, pruned: number, changed: boolean }
type Credentials = { account: string, token: string }
type Envelope = { success?: boolean, result?: unknown, result_info?: { cursor?: string } }
const identifier = /^[a-f\d]{32}$/i
async function api(credentials: Credentials, path: string, init: RequestInit, request: typeof fetch): Promise<Envelope> {
    if (!identifier.test(credentials.account) || !credentials.token || /[\r\n\0]/.test(credentials.token)) throw Error("Repository publication requires Cloudflare account credentials")
    let response: Response
    try { response = await request(`https://api.cloudflare.com/client/v4/accounts/${credentials.account}/${path}`, { ...init, headers: { authorization: `Bearer ${credentials.token}`, "content-type": "application/json" }, redirect: "error", signal: AbortSignal.timeout(30000) }) }
    catch { throw Error("Cannot reach Cloudflare repository metadata storage") }
    if (!response.ok) { void response.body?.cancel().catch(() => {}); throw Error(`Cloudflare repository metadata request failed (${response.status})`) }
    let value: Envelope
    try { value = await response.json() as Envelope } catch { throw Error("Cloudflare returned invalid repository metadata output") }
    if (!value || typeof value !== "object" || value.success !== true) throw Error("Cloudflare did not confirm repository metadata publication")
    return value
}

export async function repository_namespace(worker: string, credentials: Credentials, request: typeof fetch = fetch): Promise<string> {
    if (!/^[a-zA-Z\d_-]{1,63}$/.test(worker)) throw Error("Invalid repository Worker name")
    const response = await api(credentials, `workers/scripts/${worker}/settings`, {}, request)
    const bindings = (response.result as { bindings?: { name?: string, type?: string, namespace_id?: string }[] })?.bindings
    const matches = Array.isArray(bindings) ? bindings.filter(binding => binding && binding.name === "REPOSITORIES" && binding.type === "kv_namespace" && identifier.test(binding.namespace_id ?? "")) : []
    if (matches.length !== 1) throw Error("Deploy the selected Worker's REPOSITORIES namespace before publishing repository sources")
    return matches[0].namespace_id!
}

export async function publish_repository_catalog(catalog: Public_Repository_Catalog, namespace: string, credentials: Credentials, request: typeof fetch = fetch): Promise<Repository_Publication> {
    if (!identifier.test(namespace)) throw Error("Invalid repository metadata namespace")
    for (const [id, entry] of Object.entries(catalog)) if (!valid_subdomain_id(id) || !await read_public_repository(entry)) throw Error("Invalid public repository catalog; nothing was published")
    const base = `storage/kv/namespaces/${namespace}`, existing = new Map<string, string>(), cursors = new Set<string>()
    let cursor = ""
    do {
        const response = await api(credentials, `${base}/keys?prefix=repo%3A&limit=1000${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, {}, request)
        if (!Array.isArray(response.result)) throw Error("Cloudflare returned an invalid repository key listing")
        for (const value of response.result as { name?: unknown, metadata?: { revision?: unknown } }[]) {
            if (typeof value.name === "string" && value.name.startsWith("repo:") && valid_subdomain_id(value.name.slice(5))) existing.set(value.name, typeof value.metadata?.revision === "string" ? value.metadata.revision : "")
        }
        cursor = response.result_info?.cursor ?? ""
        if (cursor && (typeof cursor !== "string" || cursors.has(cursor) || cursors.size >= 10000)) throw Error("Cloudflare repository key pagination did not advance")
        cursors.add(cursor)
    } while (cursor)
    const removed = [...existing.keys()].filter(key => !Object.hasOwn(catalog, key.slice(5)))
    const changed = Object.entries(catalog).filter(([id, entry]) => existing.get(`repo:${id}`) !== entry.revision).map(([id, entry]) => ({ key: `repo:${id}`, value: JSON.stringify(entry), metadata: { revision: entry.revision } }))
    const bulk = async (method: "DELETE" | "PUT", values: unknown[]) => {
        for (let offset = 0; offset < values.length; offset += 100) {
            const batch = values.slice(offset, offset + 100), response = await api(credentials, `${base}/bulk`, { method, body: JSON.stringify(batch) }, request)
            const result = response.result as { successful_key_count?: number, unsuccessful_keys?: unknown[] } | null
            if (result?.unsuccessful_keys?.length || result?.successful_key_count !== undefined && result.successful_key_count !== batch.length) throw Error("Cloudflare reported incomplete repository metadata publication")
        }
    }
    await bulk("DELETE", removed) // Withdraw formerly public sources before adding or updating anything else.
    await bulk("PUT", changed)
    return { written: changed.length, pruned: removed.length, changed: Boolean(changed.length || removed.length) }
}
