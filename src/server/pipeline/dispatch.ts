/* Authenticated upstream synchronization, shared by Actions dispatch and ordinary durable CI. */
import type { Server_Config } from "../config/repositories.ts"
import { is_active, is_public, project_branches, project_view } from "../config/repositories.ts"
import { verify_origin } from "../../../shared/sign.ts"
import { api_error } from "../../../shared/http.ts"
import { limited_text } from "../../../shared/http/body.ts"
import { github_repository, pipeline_signal } from "../../../shared/protocol/pipeline.ts"
import { sync_upstream, type Sync_State } from "./sync.ts"
const synchronizing = new Map<string, Promise<Sync_State | undefined>>()
export async function pipeline_dispatch(request: Request, config: Server_Config, secret: string, seen: Map<string, number>, engine_branch = config.site.branch): Promise<Response> {
    if (request.method !== "POST") return api_error("method_not_allowed", "Use POST", 405)
    let body: string
    try { body = await limited_text(request, 2048) } catch { return api_error("bad_request", "Invalid pipeline signal size", 413) }
    const signed = new Request(request, { body })
    if (signed.headers.get("x-jazu-client") !== "pipeline-sync" || !await verify_origin(signed, secret, seen)) return api_error("unauthorized", "Signed pipeline synchronization required", 401)
    let signal
    try { signal = pipeline_signal(JSON.parse(body)) } catch { /* Reject malformed input below. */ }
    if (!signal || signal.project !== config.site.project && !Object.hasOwn(config.projects, signal.project) || !is_active(config, signal.project) || !is_public(config, signal.project) || !project_branches(config, signal.project).includes(signal.branch)) return api_error("not_found", "Unknown public pipeline", 404)
    if (signal.project === config.site.project && signal.branch !== engine_branch) return api_error("forbidden", "This node cannot execute another engine branch", 403)
    const view = project_view(config, signal.project, signal.branch)
    if (!view.pipeline || !view.upstream || github_repository(view.upstream.remote) !== signal.repository) return api_error("not_found", "Unknown pipeline upstream", 404)
    const key = `${view.file}\0${signal.project}\0${signal.branch}`
    try {
        let task = synchronizing.get(key)
        if (!task) { task = sync_upstream(view).finally(() => synchronizing.delete(key)); synchronizing.set(key, task) }
        const result = await task
        if (!result || result.status === "error" || !result.commit) return api_error("sync_unavailable", "Upstream synchronization failed", 503)
        return Response.json({ data: { status: result.status, commit: result.commit, branch: signal.branch } }, { status: 202, headers: { "cache-control": "no-store" } })
    } catch { return api_error("sync_unavailable", "Upstream synchronization failed", 503) }
}
