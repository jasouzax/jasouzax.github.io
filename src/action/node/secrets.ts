/* Construct a fresh role-scoped dotenv document; never serialize the source environment wholesale. */
import { parseEnv } from "node:util"
import { role_environment } from "../../../shared/protocol/role.ts"
import type { Node_Config } from "../../../shared/nodes.ts"
export function node_secrets(roles: readonly string[], environment: NodeJS.ProcessEnv): string {
    const values = role_environment(roles).filter(name => environment[name] !== undefined).map(name => [name, environment[name]!] as const)
    for (const name of ["SERVER_AGENT_SECRET", "ORIGIN_HMAC_SECRET"]) if ((environment[name] ?? "").length < 32) throw new Error(`Set ${name} to at least 32 characters before installing a node`)
    return values.map(([name, value]) => {
        for (const quote of ["'", '"', "`"]) {
            if (value.includes(quote)) continue
            const line = name + "=" + quote + value + quote
            if (parseEnv(line)[name] === value) return line
        }
        throw new Error(`The value of ${name} cannot be represented safely in a node dotenv file`)
    }).join("\n") + "\n"
}
export function node_environment(node:Node_Config,secrets:string):string{
    const d=node.deployment!;return secrets+`JAZU_NODE_ID=${node.id}\nJAZU_ENGINE_BRANCH=${d.branch}\nJAZU_SERVER_CONFIG=${d.site_directory}/.server/server.json\n`+(d.http_port?`JAZU_HTTP_PORT=${d.http_port}\n`:"")+(node.roles.includes("browser")?"JAZU_VIRTUAL_DISPLAY=1\n":"")
}
