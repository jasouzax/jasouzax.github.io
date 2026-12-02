/* Supply public local Git identities to the pure engine; never fetch remotes or expose server settings. */
import { execFileSync } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import type { site_model } from "../../../engine/load/model.ts"
import type { Repository_Snapshots } from "../../../engine/load/repository_snapshot.ts"
import { load_server_config, is_public, is_active, project_branches, repository_path } from "../../server/config/repositories.ts"

export function local_repository_snapshots(model: site_model, environment: NodeJS.ProcessEnv = process.env): Repository_Snapshots {
    const snapshots: Repository_Snapshots = Object.create(null), file = environment.JAZU_SERVER_CONFIG ?? join(model.root, ".server/server.json")
    if (!existsSync(file)) return snapshots
    let config: ReturnType<typeof load_server_config>
    try { config = load_server_config(file) } catch { return snapshots }
    const env: NodeJS.ProcessEnv = { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" }
    for (const name of ["PATH", "HOME", "USERPROFILE", "SYSTEMROOT", "SystemRoot", "PATHEXT"]) if (environment[name]) env[name] = environment[name]
    for (const project of model.objects.filter(node => node.tag === "project" && node.attrs.confidential !== "true")) {
        const id = project.attrs.id
        if (snapshots[id] || !is_public(config, id) || !is_active(config, id)) continue
        const directory = repository_path(config, id), branches: Record<string, string | null> = Object.create(null)
        for (const branch of project_branches(config, id)) {
            let commit: string | null = null
            try { const output = execFileSync("git", ["--git-dir", directory, "show-ref", "--verify", "--hash", `refs/heads/${branch}`], { cwd: model.root, env, encoding: "utf8", timeout: 5000, maxBuffer: 65536, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }).trim(); if (/^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(output)) commit = output } catch { /* missing/unavailable refs invalidate the previous snapshot conservatively */ }
            branches[branch] = commit
        }
        snapshots[id] = { branches }
    }
    return snapshots
}
