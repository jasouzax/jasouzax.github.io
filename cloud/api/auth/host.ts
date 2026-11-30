/* Local-only identity bridge: absent from deployed Workers and unavailable to arbitrary accounts. */
import { auth_hash, session_token } from "../auth.ts"
import { session_cookie, session_lifetime, cookie } from "./cookies.ts"
import type { Work_Env } from "../work.ts"
import { api_error } from "../../security/headers.ts"
import { encode_key } from "../../../shared/work/crypto.ts"
import { revoke_server_session } from "../../hub/revoke.ts"

export type Host_User = { subject: string, username: string, email: string, name: string }
export function host_user(env: Work_Env): Host_User | null {
    if (!env.HOST_AUTH || !env.HOST_IDENTITY) return null
    try {
        const value = JSON.parse(env.HOST_IDENTITY)
        return typeof value.subject === "string" && value.subject.startsWith("host:") && typeof value.username === "string" && value.email === `${value.username}@localhost` && typeof value.name === "string" ? value : null
    } catch { return null }
}
export async function host_login(request: Request, env: Work_Env): Promise<Response> {
    const identity = host_user(env)
    if (!identity || !env.DB) return api_error("not_found", "Host login is unavailable", 404)
    const url = new URL(request.url)
    if (request.method !== "POST") return api_error("method_not_allowed", "Use POST", 405)
    if (url.protocol !== "https:" || request.headers.get("origin") !== url.origin || request.headers.get("x-jazu-work") !== "1" || !request.headers.get("content-type")?.startsWith("application/json")) return api_error("forbidden", "Use the secure host login dialog", 403)
    // The private service validates and bounds the credentials and serializes OS password checks.
    const verified = await env.HOST_AUTH!.fetch(new Request("http://identity/verify", { method: "POST", body: request.body, duplex: "half" } as RequestInit))
    if (!verified.ok) return api_error(verified.status === 429 ? "rate_limited" : "invalid_login", verified.status === 429 ? "Too many attempts. Wait 30 seconds and try again." : "Unable to sign in with those credentials", verified.status === 429 ? 429 : 401)
    const confirmed = await verified.json() as Host_User & { remember?: boolean }
    if (confirmed.subject !== identity.subject || confirmed.username !== identity.username) return api_error("unavailable", "Host identity changed; restart the service", 503)
    const now = Date.now(), refresh = encode_key(crypto.getRandomValues(new Uint8Array(32)))
    await env.DB.prepare("INSERT INTO auth_users (subject, email, name, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(subject) DO UPDATE SET email = excluded.email, name = excluded.name").bind(identity.subject, identity.email, identity.name, now).run()
    await env.DB.prepare("INSERT INTO auth_sessions (token_hash, subject, created_at, last_seen) VALUES (?, ?, ?, ?)").bind(await auth_hash(refresh), identity.subject, now, now).run()
    const previous = session_token(request)
    if (previous) {
        await env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(await auth_hash(previous)).run()
        await revoke_server_session(env, identity.subject, await auth_hash(previous))
    }
    const session = cookie(session_cookie, refresh, session_lifetime / 1000)
    return Response.json({ signed_in: true }, { headers: { "set-cookie": confirmed.remember ? session : session.replace(/; Max-Age=\d+$/, ""), "cache-control": "no-store", "referrer-policy": "no-referrer" } })
}
