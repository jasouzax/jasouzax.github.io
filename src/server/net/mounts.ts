/* Role-owned logical locations point at working trees; no personal settings leave the node. */
import { existsSync, readdirSync, readFileSync, mkdirSync, watch } from "node:fs"
import { join } from "node:path"
import { is_active, load_server_config, project_ids, project_view } from "../config/repositories.ts"
import { home_username } from "./homes.ts"
function config_file(root: string, env: NodeJS.ProcessEnv): string { return env.JAZU_SERVER_CONFIG || join(root, existsSync(join(root, "server.json")) ? "server.json" : ".server/server.json") }
export function homes_path(root: string, env: NodeJS.ProcessEnv): string {
    const file = config_file(root, env)
    return join(existsSync(file) ? load_server_config(file).state_dir : join(root, ".server"), "client-homes")
}
export function watch_homes(root: string, env: NodeJS.ProcessEnv, changed: () => void): () => void {
    if (!(env.JAZU_NODE_ROLES || "repo").split(",").includes("repo")) return () => {}
    const base = homes_path(root, env); mkdirSync(base, { recursive: true, mode: 0o700 })
    let timer: ReturnType<typeof setTimeout> | undefined
    const watcher = watch(base, { recursive: true }, (_event, name) => {
        if (!name || /^[a-f0-9]{64}([\\/]identity\.json)?$/.test(String(name))) { clearTimeout(timer); timer = setTimeout(changed, 150) }
    })
    return () => { clearTimeout(timer); watcher.close() }
}
export function node_mounts(root: string, env: NodeJS.ProcessEnv): Record<string, string> {
    const mounts: Record<string, string> = {}
    if (!(env.JAZU_NODE_ROLES || "repo").split(",").includes("repo")) return mounts
    const file = config_file(root, env)
    if (existsSync(file)) {
        const config = load_server_config(file)
        for (const id of project_ids(config)) if (is_active(config, id)) {
            const path = project_view(config, id).site.dir
            if (existsSync(path)) mounts[`/srv/projects/${id}`] = path
        }
    }
    const base = homes_path(root, env)
    if (existsSync(base)) for (const key of readdirSync(base)) if (/^[a-f0-9]{64}$/.test(key)) try {
        const home = JSON.parse(readFileSync(join(base, key, "identity.json"), "utf8"))
        if (home.key === key && home_username.test(home.username)) mounts[`/home/${home.username}`] = join(base, key, "home")
    } catch { /* A home is not registered until its identity record is complete. */ }
    return mounts
}
