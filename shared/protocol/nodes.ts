/* Public, signed node registration. Socket attachments preserve ownership through hibernation. */
import { roles as definitions } from "../../src/server/role.ts"
export const node_roles = definitions.map(role => role.name)
export type Node_Registration = { id: string, roles: string[] }
export const node_id = (value: string) => /^(?!xn--)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value)
export function registration(id: string, roles: string[]): Node_Registration | null {
    return node_id(id) && roles.length > 0 && roles.length <= node_roles.length && roles.every(role => (node_roles as readonly string[]).includes(role)) && new Set(roles).size === roles.length ? { id, roles } : null
}
export function agent_url(origin: string, env: Record<string, string | undefined>): string {
    const value = registration(env.JAZU_NODE_ID || "personal", (env.JAZU_NODE_ROLES || "repo,api,pipeline,browser").split(","))
    if (!value) throw new Error("Invalid node identity or role registration")
    const url = new URL("/api/_/server/agent", origin.replace(/^http/, "ws"))
    url.searchParams.set("node", value.id); url.searchParams.set("roles", value.roles.join(","))
    return url.href
}
