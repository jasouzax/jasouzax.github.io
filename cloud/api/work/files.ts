/* Authenticated Work rooms project one pinned confidential server home. No browser-supplied node or identity is trusted. */
import type { Work_Env } from "../work.ts"
import { auth_hash } from "../auth.ts"
import { account_username } from "../../../shared/work/username.ts"
import { api_error, sign_origin } from "../../security/headers.ts"
import { node_origin } from "../node_origin.ts"

type Home = { home_key: string, username: string, node_id: string }
async function command(env: Work_Env, home: Home, operation: unknown, upstream: typeof fetch): Promise<Response> {
    const origin = node_origin(env, home.node_id)
    if (!origin || !env.ORIGIN_HMAC_SECRET) throw new Error("Client server unavailable")
    const target = new URL("/work-files", origin), body = JSON.stringify({ key: home.home_key, username: home.username, operation })
    const headers = await sign_origin(new Request(target, { method: "POST", body }), env.ORIGIN_HMAC_SECRET, "work-files")
    if (env.ACCESS_CLIENT_ID && env.ACCESS_CLIENT_SECRET) { headers.set("CF-Access-Client-Id", env.ACCESS_CLIENT_ID); headers.set("CF-Access-Client-Secret", env.ACCESS_CLIENT_SECRET) }
    headers.set("content-type", "application/json")
    return upstream(new Request(target, { method: "POST", headers, body, redirect: "manual", signal: AbortSignal.timeout(20000) }))
}
export async function erase_client_homes(env: Work_Env, upstream: typeof fetch = fetch): Promise<void> {
    if (!env.DB) return
    const { results } = await env.DB.prepare("SELECT home_key, username, node_id FROM work_home_erasures ORDER BY attempted_at, home_key LIMIT 25").all<Home>()
    await Promise.allSettled(results.map(async home => {
        await env.DB!.prepare("UPDATE work_home_erasures SET attempted_at = ? WHERE home_key = ?").bind(Date.now(), home.home_key).run()
        const response = await command(env, home, "erase", upstream)
        if (response.ok && (await response.json() as { result?: { erased?: boolean } }).result?.erased === true) await env.DB!.prepare("DELETE FROM work_home_erasures WHERE home_key = ?").bind(home.home_key).run()
    }))
}
export async function client_files(request: Request, env: Work_Env, subject: string, email: string, upstream: typeof fetch = fetch): Promise<Response> {
    if (!env.DB || !env.PERSONAL_ORIGIN || !env.ORIGIN_HMAC_SECRET) return api_error("files_offline", "Client files are unavailable", 503)
    if (request.method !== "POST") return api_error("method_not_allowed", "Use POST", 405)
    let operation: unknown
    const reader = request.body?.getReader(); let text = "", size = 0
    if (!reader) return api_error("invalid_request", "Filesystem command required", 400)
    try {
        const decoder = new TextDecoder("utf-8", { fatal: true })
        while (true) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 550000) return api_error("invalid_request", "Filesystem command is too large", 413); text += decoder.decode(part.value, { stream: true }) }
        text += decoder.decode(); operation = JSON.parse(text)
        if (!operation || typeof operation !== "object" || Array.isArray(operation) || !["stat", "list", "read", "write", "mkdir", "remove", "rename", "copy"].includes((operation as { op: string }).op)) throw new Error("Invalid operation")
    } catch { return api_error("invalid_request", "Invalid filesystem command", 400) }
    finally { await reader.cancel() }
    try {
        const subject_hash = await auth_hash(subject)
        let home = await env.DB.prepare("SELECT home_key, username, node_id FROM work_homes WHERE subject_hash = ?").bind(subject_hash).first<Home>()
        if (!home) {
            await erase_client_homes(env, upstream)
            const origins = JSON.parse(env.NODE_ORIGINS || "{}") as Record<string, string>
            const id = Object.keys(origins).sort().find(id => origins[id] === env.PERSONAL_ORIGIN) ?? "personal"
            if (!node_origin(env, id)) throw new Error("No repository server")
            const home_key = [...crypto.getRandomValues(new Uint8Array(32))].map(byte => byte.toString(16).padStart(2, "0")).join("")
            await env.DB.prepare("INSERT OR IGNORE INTO work_homes (subject_hash, home_key, username, node_id, created_at) SELECT ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM auth_users WHERE subject = ?)").bind(subject_hash, home_key, await account_username(email), id, Date.now(), subject).run()
            home = await env.DB.prepare("SELECT home_key, username, node_id FROM work_homes WHERE subject_hash = ?").bind(subject_hash).first<Home>()
            if (!home) throw new Error("Client home label unavailable")
        }
        const response = await command(env, home, operation, upstream)
        if (![200, 400].includes(response.status)) throw new Error("Client server unavailable")
        return Response.json({ ...await response.json() as object, username: home.username }, { status: response.status, headers: { "cache-control": "no-store", "referrer-policy": "no-referrer", vary: "Cookie" } })
    } catch { return api_error("files_offline", "Client files are unavailable; existing data was preserved", 503) }
}
