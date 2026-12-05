/* Access JWT discovery; refresh and revocation records stay hashed in D1. */
import { read_session, session_token } from "./auth.ts"
import { cookie, session_cookie, session_lifetime } from "./auth/cookies.ts"
import type { Work_Env } from "./work.ts"
import { api_error } from "../security/headers.ts"
import { read_access, issue_access } from "./auth/jwt.ts"
import { owner_claim_available } from "./auth/owner.ts"
import { host_user } from "./auth/host.ts"

export async function session_route(request: Request, env: Work_Env): Promise<Response> {
    if (!env.DB) return api_error("auth_unconfigured", "Sign-in is not configured", 503)
    if (request.method !== "GET") return api_error("method_not_allowed", "Use GET", 405)
    const host = host_user(env)
    const access = host || new URL(request.url).searchParams.get("fresh") === "1" ? null : await read_access(request, env)
    const session = access ?? await read_session(request, env)
    const response = Response.json({ user: session ? { email: session.email, name: session.name, picture: session.picture, role: session.role, ...(session.step_up ? { step_up: true } : {}) } : null, csrf: session?.csrf ?? "", google_enabled: !host && Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET), ...(host ? { host_login: true, host_login_required: env.HOST_LOGIN_REQUIRED === "1" } : {}), owner_claim: Boolean(session && await owner_claim_available(env)) }, { headers: { "cache-control": "no-store", "referrer-policy": "no-referrer", vary: "Cookie" } })
    const token = session_token(request)
    if (session && token && !host) response.headers.set("set-cookie", cookie(session_cookie, token, session_lifetime / 1000))
    if (session && !access && !host) {
        const value = await issue_access(request, env, session, session_token(request))
        if (value) response.headers.append("set-cookie", value)
    }
    return response
}
