/** Opaque short-lived Docker grants retain no long-lived token; every operation rechecks current project policy. */
import { randomBytes } from "node:crypto"
import { authorize, authorize_identity, parse_basic, type Decision, type Throttle } from "../git/http.ts"
import { verify_token, type Server_Config, type Role } from "../../config/repositories.ts"

export const repository_name = /^[a-z0-9]+(?:(?:\.|_|__|-+)[a-z0-9]+)*(?:\/[a-z0-9]+(?:(?:\.|_|__|-+)[a-z0-9]+)*)*$/
export const registry_headers = { "docker-distribution-api-version": "registry/2.0", "x-content-type-options": "nosniff", "cache-control": "no-store" }
type Actor = { user: string, role: Role | "anonymous" }
type Grant = { file: string, user: string, token_hash?: string, expires: number, scopes: Map<string, string[]> }
const grants = new Map<string, Grant>(), lifetime = 300000

export function registry_error(code: string, message: string, status: number, challenge?: string): Response {
    return Response.json({ errors: [{ code, message }] }, { status, headers: { ...registry_headers, ...(status === 401 ? { "www-authenticate": challenge ?? 'Basic realm="jazu registry", charset="UTF-8"' } : {}) } })
}
export function registry_challenge(request: Request, name?: string, write = false): Response {
    const realm = `${new URL(request.url).origin}/v2/token`
    return registry_error("UNAUTHORIZED", "Registry token required", 401, `Bearer realm="${realm}",service="jazu-registry"${name ? `,scope="repository:${name}:${write ? "pull,push" : "pull"}"` : ""}`)
}
function basic_actor(request: Request, config: Server_Config, throttle: Throttle): Actor | null {
    const header = request.headers.get("authorization")
    if (!header) return { user: "anonymous", role: "anonymous" }
    const credentials = parse_basic(header)
    if (!credentials || throttle.blocked(credentials.user) || throttle.blocked("*")) return null
    const role = verify_token(config, credentials.user, credentials.token)
    if (!role) { throttle.fail(credentials.user); throttle.fail("*"); return null }
    throttle.clear(credentials.user)
    return { user: credentials.user, role }
}
function bearer_actor(request: Request, config: Server_Config): { actor: Actor, grant: Grant } | null {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get("authorization") ?? "")?.[1], grant = token ? grants.get(token) : undefined
    if (!grant || grant.file !== config.file || grant.expires <= Date.now()) { if (token) grants.delete(token); return null }
    if (!grant.token_hash) return { actor: { user: "anonymous", role: "anonymous" }, grant }
    const current = config.collaborators[grant.user]
    return current && current.token_hash === grant.token_hash ? { actor: { user: grant.user, role: current.role }, grant } : null
}
export function registry_authorize(request: Request, config: Server_Config, throttle: Throttle, name: string, write: boolean): Decision {
    if (!request.headers.get("authorization")?.startsWith("Bearer ")) return authorize(config, throttle, name.split("/")[0], write ? "git-receive-pack" : "git-upload-pack", request.headers.get("authorization") ?? undefined)
    const verified = bearer_actor(request, config)
    if (!verified) return { status: 401, message: "Registry token expired or revoked" }
    if (!verified.grant.scopes.get(name)?.includes(write ? "push" : "pull")) return { status: 403, message: "Repository token has insufficient scope" }
    return authorize_identity(config, name.split("/")[0], write ? "write" : "read", verified.actor)
}
export function registry_authentication(request: Request, config: Server_Config, throttle: Throttle): Response | undefined {
    const url = new URL(request.url)
    if (/^\/v2\/?$/.test(url.pathname)) {
        if (!["GET", "HEAD"].includes(request.method)) return registry_error("UNSUPPORTED", "Use GET or HEAD", 405)
        const actor = request.headers.get("authorization")?.startsWith("Bearer ") ? bearer_actor(request, config)?.actor : basic_actor(request, config, throttle)
        if (!request.headers.has("authorization") || !actor) return registry_challenge(request)
        return new Response(request.method === "HEAD" ? null : "{}", { headers: { ...registry_headers, "content-type": "application/json" } })
    }
    if (url.pathname !== "/v2/token") return
    if (request.method !== "GET") return registry_error("UNSUPPORTED", "Use GET", 405)
    const actor = basic_actor(request, config, throttle)
    if (!actor) return registry_error("UNAUTHORIZED", "Registry credentials required", 401)
    const raw = url.searchParams.getAll("scope").join(" ")
    if (raw.length > 8192) return registry_error("DENIED", "Too many token scopes", 400)
    const scopes = new Map<string, string[]>()
    let count = 0
    for (const value of raw.split(/\s+/).filter(Boolean)) {
        const match = /^repository:([^:]+):((?:pull|push)(?:,(?:pull|push))*)$/.exec(value)
        if (!match || !repository_name.test(match[1]) || match[1].length > 200 || ++count > 16) return registry_error("DENIED", "Invalid repository scope", 400)
        const actions = [...new Set(match[2].split(","))]
        const allowed = new Set(scopes.get(match[1]) ?? [])
        for (const action of actions) {
            const result = authorize_identity(config, match[1].split("/")[0], action === "push" ? "write" : "read", actor)
            if (result.status === 200) allowed.add(action)
        }
        if (allowed.size) scopes.set(match[1], [...allowed])
    }
    for (const [key, grant] of grants) if (grant.expires <= Date.now()) grants.delete(key)
    if (grants.size >= 1000) grants.delete(grants.keys().next().value!)
    const token = randomBytes(32).toString("base64url")
    grants.set(token, { file: config.file, user: actor.user, ...(actor.role !== "anonymous" ? { token_hash: config.collaborators[actor.user].token_hash } : {}), scopes, expires: Date.now() + lifetime })
    return Response.json({ token, access_token: token, expires_in: lifetime / 1000, issued_at: new Date().toISOString() }, { headers: registry_headers })
}
