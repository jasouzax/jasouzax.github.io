/* A site's owner has a dedicated API origin. Platform authentication and management stay on the website origin. */
import { api_error } from "../security/headers.ts"
import { local_host, local_api_ports } from "../router/local.ts"
import { api_methods } from "../../shared/api/types.ts"

export type Api_Origin_Env = { DOMAIN: string, API_ORIGIN?: string, SITE_ORIGIN?: string, LOCAL_HOSTS?: string, LOCAL_API_PORT?: string, LOCAL_SITE_PORT?: string }
function origin(text: string): URL {
    const url = new URL(text)
    if (url.origin !== text || url.username || url.password || url.protocol !== "https:" && !(url.protocol === "http:" && (["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.hostname.endsWith(".localhost")))) throw Error("Invalid isolated API origin")
    return url
}
export function api_origins(request: Request, env: Api_Origin_Env): { api: string, site: string } {
    const verified = local_api_ports(request), api_port = verified?.api ?? env.LOCAL_API_PORT, site_port = verified?.site ?? env.LOCAL_SITE_PORT
    if (api_port && site_port && local_host(new URL(request.url).hostname, env.LOCAL_HOSTS)) {
        const api = new URL(request.url), site = new URL(request.url)
        for (const port of [api_port, site_port]) if (!/^[1-9][0-9]{0,4}$/.test(port) || Number(port) > 65535) throw Error("Invalid local API port")
        api.port = api_port; site.port = site_port
        if (!verified && api.hostname.endsWith(".onion")) site.port = api.protocol === "https:" ? "443" : "80"
        if (api.origin === site.origin) throw Error("API and website origins must differ")
        return { api: api.origin, site: site.origin }
    }
    const site = origin(env.SITE_ORIGIN ?? `https://${env.DOMAIN}`), api = origin(env.API_ORIGIN ?? `https://api.${env.DOMAIN}`)
    if (api.origin === site.origin) throw Error("API and website origins must differ")
    return { api: api.origin, site: site.origin }
}
export function api_redirect(request: Request, env: Api_Origin_Env): Response | null {
    const url = new URL(request.url), origins = api_origins(request, env)
    if (url.origin === origins.api) return null
    const target = new URL(url.pathname + url.search, origins.api)
    return new Response(null, { status: 307, headers: { location: target.href, "cache-control": "no-store", "referrer-policy": "no-referrer" } })
}
export function api_preflight(request: Request, env: Api_Origin_Env): Response | null {
    const origins = api_origins(request, env), caller = request.headers.get("origin")
    if (caller && caller !== origins.api && caller !== origins.site) return api_error("forbidden", "Untrusted API caller origin", 403)
    if (request.method !== "OPTIONS") return null
    const method = request.headers.get("access-control-request-method"), headers = (request.headers.get("access-control-request-headers") ?? "").toLowerCase().split(",").map(value => value.trim()).filter(Boolean)
    const allowed = ["authorization", "content-type", "idempotency-key", "last-event-id", "x-jazu-api-session"]
    if (!caller || !api_methods.includes(method as any) || headers.some(name => !allowed.includes(name))) return api_error("forbidden", "Unsupported API preflight", 403)
    return new Response(null, { status: 204, headers: { "access-control-allow-origin": caller, "access-control-allow-methods": api_methods.join(", "), "access-control-allow-headers": allowed.join(", "), "access-control-max-age": "600", vary: "Origin", "cache-control": "no-store" } })
}
export function api_cors(request: Request, response: Response, env: Api_Origin_Env): Response {
    const caller = request.headers.get("origin"), origins = api_origins(request, env)
    if (!caller || caller !== origins.site && caller !== origins.api) return response
    const headers = new Headers(response.headers)
    headers.set("access-control-allow-origin", caller); headers.set("access-control-expose-headers", "deprecation, sunset, x-jazu-websocket-usage")
    headers.set("vary", [headers.get("vary"), "Origin"].filter(Boolean).join(", "))
    const socket = (response as Response & { webSocket?: WebSocket }).webSocket
    return new Response(response.body, { status: response.status, headers, ...(socket ? { webSocket: socket } : {}) } as ResponseInit)
}
