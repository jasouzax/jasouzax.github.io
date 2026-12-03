/* Branch-scoped Actions signals are re-signed for the configured personal pipeline node. */
import type { worker_env } from "../router/index.ts"
import { api_error, sign_origin, verify_origin } from "../security/headers.ts"
import { limited_text } from "../../shared/http/body.ts"
import { github_repository, pipeline_signal } from "../../shared/protocol/pipeline.ts"
import { valid_subdomain_id } from "../../shared/content/ids.ts"
import { repository_catalog_entry } from "../repo/catalog.ts"
import { add_access_headers, repository_route } from "../repo/front.ts"
const seen = new Map<string, number>()
export async function pipeline_status(request: Request, env: worker_env, upstream: (request: Request) => Promise<Response> = fetch): Promise<Response> {
    if (request.method !== "GET") return api_error("method_not_allowed", "Use GET", 405)
    if ((env.PIPELINE_SECRET ?? "").length < 32 || !["master", "staging"].includes(env.PIPELINE_BRANCH ?? "")) return api_error("pipeline_unavailable", "Branch dispatch is not configured", 503)
    if (request.headers.get("x-jazu-client") !== "github-actions" || !await verify_origin(request, env.PIPELINE_SECRET!, seen)) return api_error("forbidden", "A current authenticated pipeline request is required", 403)
    const url = new URL(request.url), project = url.searchParams.get("project"), branch = url.searchParams.get("branch")
    if (!valid_subdomain_id(project) || branch !== env.PIPELINE_BRANCH || [...url.searchParams.keys()].length !== 2 || [...url.searchParams.keys()].some(key => !["project", "branch"].includes(key))) return api_error("bad_request", "Status does not match this deployment branch", 400)
    try {
        const repository = await repository_catalog_entry(env, project)
        if (!repository?.sources.some(source => source.type === "git" && github_repository(source.value))) return api_error("not_found", "Unknown public pipeline", 404)
    } catch { return api_error("pipeline_unavailable", "Public pipeline source metadata is unavailable", 503) }
    return repository_route(new Request(`https://repo.${env.DOMAIN}/${project}/_/runs?branch=${branch}`), env, [project], upstream)
}
export async function pipeline_route(request: Request, env: worker_env, upstream: (request: Request) => Promise<Response> = fetch): Promise<Response> {
    if (request.method !== "POST") return api_error("method_not_allowed", "Use POST", 405)
    if ((env.PIPELINE_SECRET ?? "").length < 32 || !["master", "staging"].includes(env.PIPELINE_BRANCH ?? "")) return api_error("pipeline_unavailable", "Branch dispatch is not configured", 503)
    let body: string
    try { body = await limited_text(request, 2048) } catch { return api_error("bad_request", "Invalid pipeline signal size", 413) }
    const signed = new Request(request, { body })
    if (signed.headers.get("x-jazu-client") !== "github-actions" || !await verify_origin(signed, env.PIPELINE_SECRET!, seen)) return api_error("forbidden", "A current authenticated pipeline signal is required", 403)
    let signal
    try { signal = pipeline_signal(JSON.parse(body)) } catch { /* Invalid JSON is rejected below. */ }
    if (!signal || signal.branch !== env.PIPELINE_BRANCH) return api_error("bad_request", "Signal does not match this deployment branch", 400)
    try {
        const repository = await repository_catalog_entry(env, signal.project)
        if (!repository?.sources.some(source => source.type === "git" && github_repository(source.value) === signal.repository)) return api_error("not_found", "Unknown public pipeline source", 404)
    } catch { return api_error("pipeline_unavailable", "Public pipeline source metadata is unavailable", 503) }
    if (!env.PERSONAL_ORIGIN || !env.ORIGIN_HMAC_SECRET) return api_error("origin_offline", "Pipeline node is not configured", 503)
    const target = new URL("/pipeline/sync", env.PERSONAL_ORIGIN)
    if (target.protocol !== "https:" && target.hostname !== "127.0.0.1") return api_error("bad_origin", "Pipeline origin requires HTTPS", 503)
    const forwarded = JSON.stringify(signal), headers = await sign_origin(new Request(target, { method: "POST", body: forwarded }), env.ORIGIN_HMAC_SECRET, "pipeline-sync")
    headers.set("content-type", "application/json"); add_access_headers(headers, env)
    try {
        const response = await upstream(new Request(target, { method: "POST", headers, body: forwarded, redirect: "manual", signal: AbortSignal.timeout(65000) }))
        if (response.status >= 300 && response.status < 400) return api_error("origin_offline", "Pipeline origin refused the signal", 503)
        return new Response(response.body, { status: response.status, headers: { "content-type": "application/json", "cache-control": "no-store" } })
    } catch { return api_error("origin_offline", "Pipeline origin is unavailable", 503) }
}
