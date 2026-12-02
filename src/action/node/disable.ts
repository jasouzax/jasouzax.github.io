/* Only retire the controller's association after the selected host confirms it has stopped. */
import { hostname } from "node:os"
import { existsSync, lstatSync, unlinkSync } from "node:fs"
import { join } from "node:path"
import { parseEnv } from "node:util"
import type { Node_Config } from "../../../shared/nodes.ts"
import type { flags } from "../../cli/config.ts"
import { manage_command } from "./manage.ts"
import { mutate_node_catalog, persist_node_roles } from "./catalog.ts"
import { remove_access } from "./access.ts"
import { readFileSync } from "node:fs"
import { roles as definitions } from "../../server/role.ts"

export async function disable_command(root: string, flags: flags, nodes: Node_Config[], requested: string[], manage = manage_command): Promise<void> {
    const id = flags.node_selected ? String(flags.node_target) : process.env.JAZU_NODE_ID ?? String(flags.node_target ?? hostname().toLowerCase())
    const node = nodes.find(node => node.id === id)
    if (!node?.deployment) throw Error("The selected node requires an existing deployment")
    if (!flags.config_file) throw Error("Disabling a node requires its authored config.json file")
    const roles = requested.filter(role => role !== "disable").flatMap(role => role === "services" ? definitions.map(definition => definition.name) : [role])
    if (roles.length) {
        const status = await manage(nodes, id, "update", Boolean(flags.node_selected), roles, true)
        await persist_node_roles(String(flags.config_file), id, status.roles)
        console.log(JSON.stringify(status, null, 2)); return
    }
    if (!flags.yes) throw Error("Confirm full node disabling with --yes; the node's data will be preserved")
    const env_file = process.env.JAZU_ENV_FILE ?? join(root, ".env")
    if (existsSync(env_file)) {
        if (!lstatSync(env_file).isFile() || lstatSync(env_file).isSymbolicLink()) throw Error("Private node access requires a regular environment file")
        parseEnv(readFileSync(env_file, "utf8"))
    }
    const status = await manage(nodes, id, "disable", Boolean(flags.node_selected))
    if (status.active || !status.disabled || status.id !== id) throw Error("The host did not confirm node disabling")
    await mutate_node_catalog(String(flags.config_file), current => {
        const selected = current.find(value => value.id === id)
        if (JSON.stringify(selected) !== JSON.stringify(node)) throw Error("The node catalog changed while disabling; the host is stopped, inspect its local association")
        return current.filter(value => value.id !== id)
    })
    if (existsSync(env_file)) remove_access(env_file, id)
    const marker = join(root, ".cache/node-local", id + ".json")
    if (existsSync(marker)) unlinkSync(marker)
    console.log(`Node ${id} is disabled; its application and data remain on the host`)
}
