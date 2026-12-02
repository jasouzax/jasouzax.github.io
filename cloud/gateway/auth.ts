/* Opaque, narrowly scoped API authority. Website cookies never authenticate on the API origin. */
import { auth_hash, session_token, read_session_hash, type Auth_Session } from "../api/auth.ts"
import type { Work_Env } from "../api/work.ts"
import { encode_key } from "../../shared/work/crypto.ts"
import { api_error } from "../security/headers.ts"
import { api_origins, type Api_Origin_Env } from "./origin.ts"

type Authority = { session: Auth_Session, hash: string }
type Record = { session_hash: string, subject: string }
const opaque = /^[A-Za-z0-9_-]{43}$/
export const origin_ticket = (value: string): string => value.startsWith("owner.") && opaque.test(value.slice(6)) ? value.slice(6) : value
async function current(record: Record | null | undefined, env: Work_Env): Promise<Authority | null> {
    if (!record) return null
    const session = await read_session_hash(record.session_hash, env, "")
    return session?.role === "owner" && !session.passkey_pending && session.subject === record.subject ? { session, hash: record.session_hash } : null
}
export async function issue_api_access(request: Request, env: Work_Env & Api_Origin_Env, session: Auth_Session): Promise<Response> {
    if (!env.DB) return api_error("unavailable", "API access storage unavailable", 503)
    const token = session_token(request)
    if (!opaque.test(token)) return api_error("forbidden", "Website session required", 403)
    const api_origin = api_origins(request, env).api, hash = await auth_hash(token), access = encode_key(crypto.getRandomValues(new Uint8Array(32))), expires_at = Date.now() + 300000
    await env.DB.prepare("DELETE FROM api_access_sessions WHERE expires_at <= ?").bind(Date.now()).run()
    await env.DB.prepare("INSERT INTO api_access_sessions (token_hash, session_hash, subject, origin, expires_at) VALUES (?, ?, ?, ?, ?)").bind(await auth_hash(access), hash, session.subject, api_origin, expires_at).run()
    return Response.json({ data: { origin: api_origin, token: access, expires_at } }, { headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } })
}
export async function api_authority(request: Request, env: Work_Env): Promise<Authority | null> {
    const header = request.headers.get("x-jazu-api-session"), url = new URL(request.url), ticket = url.searchParams.get("ticket")
    let authority: Authority | null = null
    if (header && opaque.test(header)) authority = await current(await env.DB?.prepare("SELECT session_hash, subject FROM api_access_sessions WHERE token_hash = ? AND origin = ? AND expires_at > ?").bind(await auth_hash(header), url.origin, Date.now()).first<Record>(), env)
    if (ticket?.startsWith("owner.") && opaque.test(ticket.slice(6))) {
        // Atomic consumption remains single use across Worker isolates and concurrent upgrades.
        const record = await env.DB?.prepare("DELETE FROM api_access_tickets WHERE token_hash = ? AND origin = ? AND path = ? AND expires_at > ? RETURNING session_hash, subject").bind(await auth_hash(ticket.slice(6)), url.origin, url.pathname, Date.now()).first<Record>()
        if (record) return !header || authority?.hash === record.session_hash ? current(record, env) : null
    }
    return authority
}
export async function retain_owner_ticket(request: Request, env: Work_Env, authority: Authority | null, data: unknown): Promise<void> {
    if (!authority) return
    const ticket = data as { ticket?: string, expires_at?: number }, now = Date.now(), url = new URL(request.url)
    if (!env.DB || !opaque.test(ticket?.ticket ?? "") || !Number.isSafeInteger(ticket.expires_at) || ticket.expires_at! <= now || ticket.expires_at! > now + 60000) throw Error("Invalid owner stream ticket")
    await env.DB.prepare("DELETE FROM api_access_tickets WHERE expires_at <= ?").bind(now).run()
    await env.DB.prepare("INSERT INTO api_access_tickets (token_hash, session_hash, subject, origin, path, expires_at) VALUES (?, ?, ?, ?, ?, ?)").bind(await auth_hash(ticket.ticket!), authority.hash, authority.session.subject, url.origin, url.pathname, ticket.expires_at).run()
    ticket.ticket = `owner.${ticket.ticket}`
}
