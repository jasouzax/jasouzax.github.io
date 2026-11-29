/* Public node settings and deterministic tunnel origins; no credentials or process ownership live here. */
export type Serve_Config = { host: string, port: number, static: boolean, onion?: string, cert?: string, key?: string }
export type Node_Config = { id: string, roles: string[], serve?: Partial<Serve_Config>, [key: string]: unknown }
export const serve_defaults: Serve_Config = { host: "0.0.0.0", port: 8080, static: false }
export function validate_serve(value: unknown): asserts value is Partial<Serve_Config> {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("serve must be an object")
    const serve = value as Partial<Serve_Config>
    if (serve.host !== undefined && (typeof serve.host !== "string" || !/^[a-zA-Z\d.:-]+$/.test(serve.host))) throw new Error("serve.host must be a hostname or IP address")
    if (serve.port !== undefined && (!Number.isInteger(serve.port) || serve.port < 0 || serve.port > 65535)) throw new Error("serve.port must be an integer from 0 to 65535")
    if (serve.static !== undefined && typeof serve.static !== "boolean") throw new Error("serve.static must be boolean")
    if (serve.onion !== undefined && (typeof serve.onion !== "string" || !/^[a-z2-7]{56}\.onion$/.test(serve.onion))) throw new Error("serve.onion must be a v3 onion address")
    for (const name of ["cert", "key"] as const) if (serve[name] !== undefined && (typeof serve[name] !== "string" || !serve[name])) throw new Error(`serve.${name} must be a certificate file path`)
}
export function validate_nodes(value: unknown): asserts value is Node_Config[] {
    if (!Array.isArray(value)) throw new Error("servers must be a list of nodes")
    const ids = new Set<string>()
    for (const node of value) {
        if (!node || typeof node !== "object" || typeof node.id !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,54}[a-z0-9])?$/.test(node.id)) throw new Error("Node ids must be lowercase DNS labels of at most 56 characters for their -server hostname")
        if (ids.has(node.id)) throw new Error(`Duplicate node id ${node.id}`)
        ids.add(node.id)
        if (!Array.isArray(node.roles) || node.roles.some((role: unknown) => typeof role !== "string" || !/^[a-z][a-z0-9-]*$/.test(role)) || new Set(node.roles).size !== node.roles.length) throw new Error(`Node ${node.id} requires a list of distinct role names`)
        if (node.serve !== undefined) validate_serve(node.serve)
    }
}
export function node_origin(base_url: string, id: string): string { validate_nodes([{ id, roles: [] }]); return `https://${id}-server.${new URL(base_url).hostname}` }
export function role_nodes(nodes: Node_Config[], role: string): Node_Config[] { return nodes.filter(node => node.roles.includes(role)) }
export function role_origin(config: { base_url: string, servers: Node_Config[] }, role: string): string | undefined {
    const node = role_nodes(config.servers, role)[0]
    return node ? node_origin(config.base_url, node.id) : undefined
}
