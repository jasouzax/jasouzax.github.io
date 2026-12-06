/** The node authenticates registry tokens. Cookies and credentials never reach a fallback provider. */
import type { worker_env } from "../router/index.ts"
import { sign_origin } from "../security/headers.ts"
import { add_access_headers } from "./front.ts"
import { public_package_read } from "./packages.ts"

export async function personal_registry(request: Request, env: worker_env, upstream: (request: Request) => Promise<Response> = fetch): Promise<Response> {
    const url = new URL(request.url)
    const unavailable = () => Response.json({ errors: [{ code: "UNAVAILABLE", message: "Personal registry is unavailable" }] }, { status: 503, headers: { "docker-distribution-api-version": "registry/2.0", "cache-control": "no-store" } })
    const fallback = async () => {
        if (["GET", "HEAD"].includes(request.method) && !request.headers.has("authorization")) return await public_package_read(request, env, upstream) ?? unavailable()
        return unavailable()
    }
    if (!env.PERSONAL_ORIGIN || !env.ORIGIN_HMAC_SECRET) {
        if (["/v2", "/v2/"].includes(url.pathname) && ["GET", "HEAD"].includes(request.method)) return await public_package_read(request, env, upstream) ?? unavailable()
        return fallback()
    }
    const target = new URL(url.pathname + url.search, env.PERSONAL_ORIGIN)
    if (target.protocol !== "https:" && target.hostname !== "127.0.0.1") return unavailable()
    const headers = await sign_origin(new Request(target, { method: request.method }), env.ORIGIN_HMAC_SECRET, "registry", Date.now(), "stream")
    add_access_headers(headers, env)
    for (const name of ["authorization", "accept", "content-type", "content-length", "content-range", "range", "if-none-match"]) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!)
    try {
        const body = !["GET", "HEAD"].includes(request.method) ? request.body : undefined
        const response = await upstream(new Request(target, { method: request.method, headers, redirect: "manual", signal: AbortSignal.any([request.signal, AbortSignal.timeout(10 * 60_000)]), ...(body ? { body, duplex: "half" } : {}) } as RequestInit))
        if (response.status >= 500) { void response.body?.cancel().catch(() => {}); return fallback() }
        if (response.status >= 300 && response.status < 400 && response.status !== 304) { void response.body?.cancel().catch(() => {}); return unavailable() }
        const output = new Headers(response.headers), location = output.get("location")
        output.delete("set-cookie")
        const challenge = output.get("www-authenticate")
        if (challenge?.startsWith("Bearer ")) output.set("www-authenticate", challenge.replace(/realm="[^"]*"/, `realm="${url.origin}/v2/token"`))
        if (location) {
            const next = new URL(location, request.url)
            if (next.origin !== url.origin || !next.pathname.startsWith("/v2/")) { void response.body?.cancel().catch(() => {}); return unavailable() }
        }
        return new Response(response.body, { status: response.status, headers: output })
    } catch { return fallback() }
}
