/* LAN repository transport uses the local node and never falls back to an internet provider. */
import type { worker_env } from "../router/index.ts"
import { read_session, valid_csrf } from "../api/auth.ts"
import { host_user } from "../api/auth/host.ts"
import { api_error, sign_origin } from "../security/headers.ts"
import { forward_git } from "./front.ts"
import { valid_subdomain_id } from "../../shared/content/ids.ts"

export async function local_repository(request: Request, env: worker_env): Promise<Response> {
    if (!host_user(env) || !env.LOCAL_REPO_AUTH || !env.PERSONAL_ORIGIN || !env.ORIGIN_HMAC_SECRET) return api_error("not_found", "Local repositories are unavailable", 404)
    const url = new URL(request.url), match = /^\/api\/_\/repo\/([a-z0-9-]+)\/(info\/refs|git-upload-pack|git-receive-pack|_\/(?:refs|tree|blob|log|runs))$/.exec(url.pathname)
    if (!match || !valid_subdomain_id(match[1])) return api_error("not_found", "Unknown repository operation", 404)
    if (url.protocol !== "https:") return api_error("forbidden", "Local repositories require HTTPS", 403)
    const session = await read_session(request, env), owner = session?.role === "owner"
    if (owner && request.method !== "GET" && !valid_csrf(request, session)) return api_error("forbidden", "Repository writes require owner intent", 403)
    const [, id, operation] = match
    if (!operation.startsWith("_/")) {
        const forwarded = new Request(request)
        if (owner) forwarded.headers.set("authorization", env.LOCAL_REPO_AUTH)
        return forward_git(forwarded, env, id, operation, url.search, fetch)
    }
    if (request.method !== "GET") return api_error("method_not_allowed", "Use GET", 405)
    const action = operation.slice(2), target = new URL(`/${action === "runs" ? "ci" : "git"}/${id}/${action}${url.search}`, env.PERSONAL_ORIGIN)
    const headers = await sign_origin(new Request(target), env.ORIGIN_HMAC_SECRET, owner ? "local-owner" : "public")
    return fetch(new Request(target, { headers, redirect: "manual", signal: AbortSignal.timeout(15000) }))
}
