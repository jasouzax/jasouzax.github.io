/* Versioned custom API routing only. The personal server remains authoritative for access, tokens, limits and schemas. */
import type { worker_env, worker_context } from "./router/index.ts"
import { api_authority, retain_owner_ticket, origin_ticket } from "./gateway/auth.ts"
import { api_redirect, api_preflight, api_cors } from "./gateway/origin.ts"
import { api_error, sign_origin } from "./security/headers.ts"
import { add_access_headers } from "./repo/front.ts"
import { api_header, api_limit, api_transport_limit, api_methods, type Api_Call, type Api_Manifest, type Api_Result } from "../shared/api/types.ts"
import { valid_subdomain_id } from "../shared/content/ids.ts"
import { match_route, route_segments } from "../shared/api/routes.ts"
import { live_response } from "./gateway/live.ts"
import { node_origin } from "./api/node_origin.ts"
type Fetcher = (request: Request) => Promise<Response>
const manifests = new Map<string, { value: Api_Manifest, expires: number }>()
export function versioned_target(path: string): { id: string, version: number, path: string } | null {
    const match = /^\/api\/([a-z0-9-]+)\/v([1-9][0-9]{0,3})(\/.*)?$/.exec(path)
    return match && valid_subdomain_id(match[1]) ? { id: match[1], version: Number(match[2]), path: match[3] || "/" } : null
}
async function bounded_body(request: Request): Promise<{ value: unknown, raw?: string }> {
    if (!request.body) return { value: undefined }
    if (!request.headers.get("content-type")?.startsWith("application/json")) throw new Error("content_type")
    const reader = request.body.getReader(), chunks: Uint8Array[] = []; let size = 0
    try { while (true) { const next = await reader.read(); if (next.done) break; size += next.value.length; if (size > api_limit) throw new Error("body_limit"); chunks.push(next.value) } }
    finally { await reader.cancel() }
    const bytes = new Uint8Array(size); let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
    return { value: size ? JSON.parse(raw) : undefined, raw }
}
async function origin_call(env: worker_env, path: string, body: unknown, upstream: Fetcher, selected = env.PERSONAL_ORIGIN): Promise<Response> {
    const origin = new URL(selected!)
    if (origin.origin !== selected || origin.username || origin.password || origin.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(origin.hostname)) throw new Error("Invalid API origin")
    const target = new URL(path, origin), text = JSON.stringify(body)
    const headers = await sign_origin(new Request(target, { method: "POST", body: text }), env.ORIGIN_HMAC_SECRET!, "api-gateway")
    add_access_headers(headers, env); headers.set("content-type", "application/json")
    return upstream(new Request(target, { method: "POST", body: text, headers, redirect: "manual", signal: AbortSignal.timeout(35000) }))
}
export async function custom_api_route(request: Request, env: worker_env, upstream: Fetcher = fetch, context?: worker_context): Promise<Response> {
    try {
        const redirect = api_redirect(request, env)
        if (redirect) return redirect
        const preflight = api_preflight(request, env)
        if (preflight) return preflight
        return api_cors(request, await api_response(request, env, upstream, context), env)
    } catch { return api_error("api_offline", "Custom API origin is unavailable", 503) }
}
async function api_response(request: Request, env: worker_env, upstream: Fetcher, context?: worker_context): Promise<Response> {
    const url = new URL(request.url), target = versioned_target(url.pathname)
    if (!target) return api_error("not_found", "Unknown versioned API", 404)
    if (!env.ORIGIN_HMAC_SECRET) return api_error("api_offline", "Custom API origin is unavailable", 503)
    if (!api_methods.includes(request.method as any)) return api_error("method_not_allowed", "Unsupported API method", 405)
    let segments: string[], body: { value: unknown, raw?: string }
    try { segments = route_segments(target.path); body = await bounded_body(request) }
    catch (error) { const code = (error as Error).message; return api_error(code === "body_limit" ? "body_too_large" : code === "content_type" ? "unsupported_media_type" : "invalid_request", "Use a bounded JSON body and valid API path", code === "body_limit" ? 413 : code === "content_type" ? 415 : 400) }
    const authority = await api_authority(request, env)
    if (request.headers.has("x-jazu-api-session") && !authority) return api_error("forbidden", "API session expired", 403)
    try {
        let selected_origin = env.PERSONAL_ORIGIN
        if (env.SERVER_HUB) {
            const owner = await env.SERVER_HUB.get(env.SERVER_HUB.idFromName("main")).fetch(new Request(`https://server.internal/api-owner/${target.id}`, { headers: { "x-jazu-role": "worker" } }))
            if (owner.status === 404) return api_error("not_found", "API unavailable", 404)
            if (!owner.ok) throw Error("API registry unavailable")
            const holder = await owner.json() as { node?: string }
            if (!holder.node) throw Error("API holder unavailable")
            selected_origin = node_origin(env, holder.node)
        }
        if (!selected_origin) return api_error("api_offline", "API holder is offline or unconfigured", 503)
        const cache_key = `${selected_origin}/${target.id}/v${target.version}`, cached = manifests.get(cache_key)
        let manifest = cached && cached.expires > Date.now() ? cached.value : null
        if (!manifest) {
            const response = await origin_call(env, "/custom-api/_/manifest", { id: target.id, version: target.version }, upstream, selected_origin)
            if (response.status !== 200) return api_error(response.status === 404 ? "not_found" : "api_offline", "API unavailable", response.status === 404 ? 404 : 503)
            manifest = await response.json() as Api_Manifest
            if (manifest.id !== target.id || manifest.version !== target.version || !Array.isArray(manifest.routes) || manifest.routes.length > 256 || manifest.routes.some(route => route.headers && (!Array.isArray(route.headers) || route.headers.length > 16 || route.headers.some(name => !api_header(name))))) throw new Error("Invalid API manifest")
            manifests.set(cache_key, { value: manifest, expires: Date.now() + 60000 })
            if (manifests.size > 128) manifests.delete(manifests.keys().next().value!)
        }
        const routes = manifest.routes.filter(route => match_route(route_segments(route.path, true), segments))
        if (!routes.length) return api_error("not_found", "API route unavailable", 404)
        const declared = routes.find(route => route.method === request.method) ?? (request.method === "HEAD" ? routes.find(route => route.method === "GET") : undefined) ?? routes[0]
        const websocket = request.headers.get("upgrade")?.toLowerCase() === "websocket"
        if (declared.transport && declared.transport !== "ticket") {
            if (request.method !== "GET") return api_error("method_not_allowed", "Streams require GET", 405)
            if (websocket !== (declared.transport === "websocket")) return api_error("invalid_transport", "Use the declared SSE or WebSocket transport", 400)
            if (websocket && !url.searchParams.has("ticket") && !request.headers.has("authorization")) return api_error("forbidden", "Browser WebSockets require a single-use stream ticket", 403)
        } else if (websocket) return api_error("invalid_transport", "Not a WebSocket endpoint", 400)
        const query: Api_Call["query"] = Object.create(null)
        for (const [name, raw] of url.searchParams) { const value = name === "ticket" ? origin_ticket(raw) : raw, old = query[name]; query[name] = old === undefined ? value : Array.isArray(old) ? [...old, value] : [old, value] }
        const headers: Record<string, string> = {}
        for (const name of new Set(["authorization", "content-type", "accept", "idempotency-key", "last-event-id", ...(declared.headers ?? [])])) if (request.headers.has(name)) { const value = request.headers.get(name)!; if (value.length > 2048) return api_error("invalid_request", "API header exceeds the transport limit", 400); headers[name] = value }
        const call: Api_Call = { method: request.method, path: target.path, query, headers, ...(declared.raw ? { raw_body: body.raw ?? "" } : { body: body.value }), actor: { owner: !!authority, ...(authority ? { subject: authority.session.subject } : {}) }, ip: request.headers.get("cf-connecting-ip") ?? "anonymous", request_id: crypto.randomUUID() }
        if (new TextEncoder().encode(JSON.stringify(call)).length > api_transport_limit) return api_error("body_too_large", "API call exceeds the transport limit", 413)
        const response = await origin_call(env, `/custom-api/${target.id}/v${target.version}`, call, upstream, selected_origin)
        if (response.status !== 200) return api_error("api_offline", "API origin rejected the request", 503)
        const result = await response.json() as Api_Result
        if (result.stream && result.status === 200) {
            if (result.stream.transport !== declared.transport || !/^[A-Za-z0-9_-]{43}$/.test(result.stream.id) || !/^[a-f0-9]{24}:\d{1,16}$/.test(result.stream.cursor)) throw new Error("Invalid stream descriptor")
            return live_response(request, env, target.id, target.version, result.stream, authority ? { session: authority.hash, subject: authority.session.subject } : undefined, result.headers, task => context?.waitUntil(task))
        }
        if (result.status === 200 && declared.transport === "ticket") await retain_owner_ticket(request, env, authority, (result.body as any)?.data)
        if (!Number.isInteger(result.status) || result.status < 200 || result.status > 599 || JSON.stringify(result.body).length > api_limit) throw new Error("Invalid API response envelope")
        const output = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "content-security-policy": "sandbox; default-src 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer" })
        for (const [name, value] of Object.entries(result.headers ?? {})) if (/^(x-[a-z0-9-]+|etag|last-modified|location|retry-after|deprecation|sunset)$/i.test(name) && !/^(x-content-type-options|x-frame-options)$/i.test(name)) output.set(name, value)
        return new Response(request.method === "HEAD" || [204, 304].includes(result.status) ? null : JSON.stringify(result.body), { status: result.status, headers: output })
    } catch { return api_error("api_offline", "Custom API origin is unavailable", 503) }
}
