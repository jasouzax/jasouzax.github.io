/* Role-owned logical locations point at working trees; no personal settings leave the node. */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { is_active, load_server_config, project_ids, project_view } from "../config/repositories.ts"
export function node_mounts(root: string, env: NodeJS.ProcessEnv): Record<string, string> {
    const mounts: Record<string, string> = {}
    if (!(env.JAZU_NODE_ROLES || "repo").split(",").includes("repo")) return mounts
    const file = env.JAZU_SERVER_CONFIG || join(root, ".server/server.json")
    if (!existsSync(file)) return mounts
    const config = load_server_config(file)
    for (const id of project_ids(config)) if (is_active(config, id)) {
        const path = project_view(config, id).site.dir
        if (existsSync(path)) mounts[`/srv/projects/${id}`] = path
    }
    return mounts
}
