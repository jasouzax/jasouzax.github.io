/* Durable API-id ownership. A stopped/offline node keeps its claims until its explicit catalog update. */
import { node_id } from "../../shared/protocol/nodes.ts"
import { valid_subdomain_id } from "../../shared/content/ids.ts"
import { verify_origin, api_error } from "../security/headers.ts"
import { node_origin } from "../api/node_origin.ts"

type Catalog = { revision: number, ids: string[] }
type Store = { get<T>(key: string): Promise<T | undefined>, put(key: string, value: unknown): Promise<void> }
type Env = { ORIGIN_HMAC_SECRET?: string, NODE_ORIGINS?: string, PERSONAL_ORIGIN?: string }
export class Api_Registry {
    private queue: Promise<unknown> = Promise.resolve()
    constructor(private store: Store, private env: Env) {}
    async register(request: Request): Promise<Response> {
        if (request.method !== "POST") return api_error("method_not_allowed", "Use signed POST registration", 405)
        if (!this.env.ORIGIN_HMAC_SECRET || request.headers.get("x-jazu-client") !== "api-register") return api_error("forbidden", "Signed API registration required", 403)
        const reader = request.body?.getReader(), parts: Uint8Array[] = []; let size = 0
        if (!reader) return api_error("invalid_request", "API catalog required", 400)
        try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.length; if (size > 32768) return api_error("body_too_large", "API catalog exceeds its limit", 413); parts.push(part.value) } }
        finally { await reader.cancel() }
        const bytes = new Uint8Array(size); let at = 0
        for (const part of parts) { bytes.set(part, at); at += part.length }
        const signed = new Request(request, { body: bytes })
        if (!await verify_origin(signed, this.env.ORIGIN_HMAC_SECRET, new Map())) return api_error("forbidden", "Invalid API registration signature", 403)
        let body: { node: string, revision: number, ids: string[] }
        try {
            body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
            if (!node_id(body.node) || !node_origin(this.env, body.node) || !Number.isSafeInteger(body.revision) || body.revision < 1 || !Array.isArray(body.ids) || body.ids.length > 256 || body.ids.some(id => typeof id !== "string" || !valid_subdomain_id(id)) || new Set(body.ids).size !== body.ids.length || Object.keys(body).some(key => !["node", "revision", "ids"].includes(key))) throw Error()
        } catch { return api_error("invalid_request", "Configure the node origin and send a bounded API catalog", 400) }
        // Serialize the read/check/write across concurrent fetch events, including replays after hibernation.
        const operation = this.queue.then(async () => {
            const catalogs = await this.store.get<Record<string, Catalog>>("versioned-api-catalogs") ?? {}
            const previous = catalogs[body.node]
            if (body.revision === previous?.revision && JSON.stringify([...body.ids].sort()) === JSON.stringify(previous.ids)) return Response.json({ registered: true })
            if (body.revision <= (previous?.revision ?? 0)) return api_error("stale_registration", "API catalog revision is stale; retain the node's registry revision file", 409)
            for (const id of body.ids) {
                const holder = Object.entries(catalogs).find(([node, catalog]) => node !== body.node && catalog.ids.includes(id))
                if (holder) return api_error("api_conflict", `API ${id} is held by node ${holder[0]}`, 409)
            }
            const updated = { ...catalogs, [body.node]: { revision: body.revision, ids: [...body.ids].sort() } }
            if (Object.keys(updated).length > 32 || new TextEncoder().encode(JSON.stringify(updated)).length > 98304) return api_error("capacity", "API registry capacity reached", 413)
            await this.store.put("versioned-api-catalogs", updated)
            return Response.json({ registered: true })
        })
        this.queue = operation.catch(() => {})
        return operation
    }
    async owner(id: string): Promise<Response> {
        if (!valid_subdomain_id(id)) return api_error("not_found", "API unavailable", 404)
        await this.queue
        const catalogs = await this.store.get<Record<string, Catalog>>("versioned-api-catalogs") ?? {}
        const node = Object.keys(catalogs).find(node => catalogs[node].ids.includes(id))
        return node ? Response.json({ node }) : api_error("not_found", "API unavailable", 404)
    }
}
