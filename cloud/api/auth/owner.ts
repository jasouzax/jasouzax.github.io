/* Ownership is an immutable Google subject, never a public address or a username. */
import type { Work_Env } from "../work.ts"
import { auth_hash, read_session, valid_csrf } from "../auth.ts"
import { api_error } from "../../security/headers.ts"
import { host_user } from "./host.ts"

export async function owner_subject(env: Work_Env): Promise<string | null> {
    const host = host_user(env)
    if (host) return host.subject
    if (env.GOOGLE_ADMIN_SUB) return env.GOOGLE_ADMIN_SUB
    return (await env.DB?.prepare("SELECT subject FROM auth_owner_claims WHERE id = 1").first<{ subject: string }>())?.subject ?? null
}
export async function owner_claim_available(env: Work_Env): Promise<boolean> {
    return Boolean(env.OWNER_CLAIM_HASH && !await owner_subject(env))
}
export async function owner_claim(request: Request, env: Work_Env): Promise<Response> {
    if (request.method !== "POST") return api_error("method_not_allowed", "Use POST", 405)
    const session = await read_session(request, env)
    if (!session || !valid_csrf(request, session)) return api_error("forbidden", "Sign in before claiming ownership", 403)
    if (!await owner_claim_available(env)) return api_error("claim_closed", "Ownership has already been established", 409)
    // The high-entropy code travels only in a bounded header, never a URL, log or stored plaintext.
    const code = request.headers.get("x-jazu-owner-code") ?? ""
    if (!/^[A-Za-z0-9_-]{43}$/.test(code) || await auth_hash(code) !== env.OWNER_CLAIM_HASH) return api_error("invalid_code", "Invalid owner code", 403)
    const claimed = await env.DB!.prepare("INSERT OR IGNORE INTO auth_owner_claims (id, subject, claim_hash) VALUES (1, ?, ?) RETURNING subject").bind(session.subject, env.OWNER_CLAIM_HASH).first<{ subject: string }>()
    if (!claimed) return api_error("claim_closed", "Ownership has already been established", 409)
    return Response.json({ claimed: true, passkeys_required: 2 }, { headers: { "cache-control": "no-store", "referrer-policy": "no-referrer" } })
}
