/* Dispatch fixed system APIs, versioned custom APIs and published automation APIs. */
import { api_error } from "../security/headers.ts"
import { work_route } from "../api/work.ts"
import { session_route } from "../api/session.ts"
import { health_route } from "../api/health.ts"
import { auth_route } from "../api/auth.ts"
import { realtime_route } from "../room/room.ts"
import { push_route } from "../api/push.ts"
import { projects_route } from "../api/projects.ts"
import { gateway_route, gateway_target, server_route } from "../api/server.ts"
import type { worker_env, worker_context } from "./index.ts"
import { custom_api_route, versioned_target } from "../gateway.ts"
import { apis_route } from "../api/apis.ts"
import { local_repository } from "../repo/local.ts"
import { pipeline_route, pipeline_status } from "../api/pipeline.ts"
export async function api_route(request: Request, env: worker_env, context?: worker_context, upstream: (request: Request) => Promise<Response> = fetch): Promise<Response> {
    const url = new URL(request.url), path = url.pathname
    if (path === "/api/_/pipeline/sync") return pipeline_route(request, env, upstream)
    if (path === "/api/_/pipeline/runs") return pipeline_status(request, env, upstream)
    if (path === "/api/_/api-registry") return env.SERVER_HUB ? env.SERVER_HUB.get(env.SERVER_HUB.idFromName("main")).fetch(request) : api_error("api_offline", "API registry unavailable", 503)
    if (/^\/api\/_\/live\/[a-z0-9-]+\/v[1-9][0-9]{0,3}\/[a-f0-9]{64}$/.test(path)) {
        const relay = env.API_LIVE
        if (!relay) return api_error("api_offline", "Live transport unavailable", 503)
        return relay.get(relay.idFromName(path)).fetch(request)
    }
    if (path.startsWith("/api/_/repo/")) return local_repository(request, env)
    if (path === "/api/_/apis" || path.startsWith("/api/_/apis/")) return apis_route(request, env)
    if (path.startsWith("/api/_/projects/")) return projects_route(request, env)
    if (path === "/api/_/realtime") return realtime_route(request, env)
    if (path === "/api/_/server" || path.startsWith("/api/_/server/")) return server_route(request, env)
    if (path.startsWith("/api/_/push/")) return push_route(request, env)
    if (path === "/api/_/session") return session_route(request, env)
    if (path.startsWith("/api/_/auth/")) return auth_route(request, env)
    if (path === "/api" && ["GET", "HEAD"].includes(request.method)) return Response.json({ name: "jazu", version: "v1", health: "/api/_/health", git: `https://repo.${env.DOMAIN}/jazu/_/refs`, runs: `https://repo.${env.DOMAIN}/jazu/_/runs` }, { headers: { "cache-control": "no-store" } })
    if (path === "/api/_/health") return health_route(request, env)
    if (path === "/api/_/work" || path.startsWith("/api/_/work/")) return work_route(request, env)
    if (versioned_target(path)) return custom_api_route(request, env, fetch, context)
    const automation = gateway_target(path)
    if (automation) return gateway_route(request, env, automation.name, automation.rest)
    return api_error("not_implemented", "This API is not enabled; no client data is accepted", 501)
}
