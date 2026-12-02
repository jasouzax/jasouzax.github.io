/* Public node settings and deterministic tunnel origins; no credentials or process ownership live here. */
import { roles } from "./protocol/role.ts"
export type Serve_Config = { host: string, port: number, static: boolean, onion?: string, cert?: string, key?: string }
export type Deployment_Config = {
    method: "exe" | "script" | "container"
    directory: string
    branch: string
    service?: string
    service_scope?: "system" | "user"
    init?: "systemd" | "openrc" | "runit"
    site_directory?: string
    http_port?: number
    runit_directory?: "/var/service"|"/etc/service"|"/run/runit/service"
    container?: string
    image?: string
    env_file?: string
    env_files?: string[]
    ports?: string[]
    ssh_fingerprint?: string
    origin?: string
    health_url?: string
}
export type Node_Config = { id: string, roles: string[], serve?: Partial<Serve_Config>, deployment?: Deployment_Config, [key: string]: unknown }
export function validate_deployment(value: unknown): asserts value is Deployment_Config {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("deployment must be an object")
    const d = value as Deployment_Config
    if (Object.keys(d).some(key => !["method", "directory", "branch", "service", "service_scope", "init", "site_directory", "http_port", "runit_directory", "container", "image", "env_file", "env_files", "ports", "ssh_fingerprint", "origin", "health_url"].includes(key))) throw new Error("Unknown deployment setting; SSH credentials belong in the private environment")
    if (!["exe", "script", "container"].includes(d.method)) throw new Error("deployment.method must be exe, script or container")
    if (typeof d.directory !== "string" || !d.directory.startsWith("/") || d.directory === "/" || /[\x00-\x1f]/.test(d.directory) || d.directory.split("/").includes("..")) throw new Error("deployment.directory must be an absolute POSIX installation path")
    if (typeof d.branch !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/.test(d.branch) || d.branch.includes("//") || d.branch.endsWith("/")) throw new Error("deployment.branch must be a Git branch name")
    if (d.method !== "container" && (!d.service || !/^[a-zA-Z0-9][a-zA-Z0-9_.@-]*$/.test(d.service))) throw new Error("Executable and script deployments require a service name")
    if (d.service_scope !== undefined && !["system", "user"].includes(d.service_scope)) throw new Error("deployment.service_scope must be system or user")
    if (d.init !== undefined && !["systemd", "openrc", "runit"].includes(d.init)) throw new Error("deployment.init must be systemd, openrc or runit")
    if (d.service_scope === "user" && d.init && d.init !== "systemd") throw new Error("User service scope requires systemd")
    if (d.site_directory !== undefined && (!d.site_directory.startsWith("/") || d.site_directory === "/" || /[\x00-\x1f]/.test(d.site_directory) || d.site_directory.split("/").includes(".."))) throw new Error("deployment.site_directory must be an absolute POSIX site path")
    if(d.http_port!==undefined&&(d.method==="container"||!Number.isInteger(d.http_port)||d.http_port<1||d.http_port>65535))throw Error("deployment.http_port must be a native node's TCP listener port")
    if(d.runit_directory!==undefined&&(d.init!=="runit"||!["/var/service","/etc/service","/run/runit/service"].includes(d.runit_directory)))throw Error("Invalid active runit service directory")
    if (d.method === "container" && (!d.container || !/^[a-z0-9][a-z0-9_-]*$/.test(d.container))) throw new Error("Container deployments require a container name")
    if (d.image !== undefined && !/^[a-z0-9][a-z0-9/_.:-]*$/.test(d.image)) throw new Error("Invalid container image name")
    if (d.env_file !== undefined && (!d.env_file.startsWith("/") || /[\x00-\x1f]/.test(d.env_file))) throw new Error("deployment.env_file must be an absolute path on the node")
    if (d.env_files !== undefined && (d.env_file !== undefined || !Array.isArray(d.env_files) || !d.env_files.length || d.env_files.some(file => typeof file !== "string" || !file.startsWith("/") || /[\x00-\x1f]/.test(file)))) throw new Error("deployment.env_files must list absolute paths on the node; choose env_file or env_files")
    if (d.ports !== undefined && (!Array.isArray(d.ports) || d.ports.some(p => typeof p !== "string" || !/^(?:127\.0\.0\.1:|0\.0\.0\.0:)?\d{1,5}:\d{1,5}$/.test(p) || p.split(":").slice(-2).some(n => Number(n) < 1 || Number(n) > 65535)))) throw new Error("Invalid container port mapping")
    if (d.ssh_fingerprint !== undefined && !/^SHA256:[A-Za-z0-9+/]{43}$/.test(d.ssh_fingerprint)) throw new Error("Invalid SSH host fingerprint")
    for (const field of ["origin", "health_url"] as const) if (d[field] !== undefined) {
        let url: URL
        try { url = new URL(d[field]!) } catch { throw new Error(`Invalid deployment.${field}`) }
        if (url.username || url.password || !["http:", "https:"].includes(url.protocol) || field === "origin" && (url.pathname !== "/" || url.search || url.hash) || field === "health_url" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw new Error(`Invalid deployment.${field}`)
    }
}
export const serve_defaults: Serve_Config = { host: "0.0.0.0", port: 8080, static: false }
export function validate_serve(value: unknown): asserts value is Partial<Serve_Config> {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("serve must be an object")
    const serve = value as Partial<Serve_Config>
    if (Object.keys(serve).some(key => !["host", "port", "static", "onion", "cert", "key"].includes(key))) throw new Error("Unknown serve setting")
    if (serve.host !== undefined && (typeof serve.host !== "string" || !/^[a-zA-Z\d.:-]+$/.test(serve.host))) throw new Error("serve.host must be a hostname or IP address")
    if (serve.port !== undefined && (!Number.isInteger(serve.port) || serve.port < 0 || serve.port > 65535)) throw new Error("serve.port must be an integer from 0 to 65535")
    if (serve.static !== undefined && typeof serve.static !== "boolean") throw new Error("serve.static must be boolean")
    if (serve.onion !== undefined && (typeof serve.onion !== "string" || !/^[a-z2-7]{56}\.onion$/.test(serve.onion))) throw new Error("serve.onion must be a v3 onion address")
    for (const name of ["cert", "key"] as const) if (serve[name] !== undefined && (typeof serve[name] !== "string" || !serve[name])) throw new Error(`serve.${name} must be a certificate file path`)
}
export function validate_nodes(value: unknown): asserts value is Node_Config[] {
    if (!Array.isArray(value)) throw new Error("servers must be a list of nodes")
    const ids = new Set<string>()
    const installations = new Set<string>()
    for (const node of value) {
        if (!node || typeof node !== "object" || typeof node.id !== "string" || !/^[a-z0-9](?:[a-z0-9-]{0,54}[a-z0-9])?$/.test(node.id)) throw new Error("Node ids must be lowercase DNS labels of at most 56 characters for their -server hostname")
        if (ids.has(node.id)) throw new Error(`Duplicate node id ${node.id}`)
        ids.add(node.id)
        if (!Array.isArray(node.roles) || node.roles.some((role: unknown) => typeof role !== "string" || !/^[a-z][a-z0-9-]*$/.test(role)) || new Set(node.roles).size !== node.roles.length) throw new Error(`Node ${node.id} requires a list of distinct role names`)
        for (const name of node.roles) if (!roles.some(role => role.name === name)) throw new Error(`Unknown node role ${name} on ${node.id}`)
        if (node.serve !== undefined) validate_serve(node.serve)
        if (node.deployment !== undefined) {
            validate_deployment(node.deployment)
            const directory = node.deployment.directory.replace(/\/+$/, "")
            if ([...installations].some(existing => directory === existing || directory.startsWith(existing + "/") || existing.startsWith(directory + "/"))) throw new Error("Node deployment checkouts must have separate directories")
            installations.add(directory)
        }
    }
}
export function node_origin(base_url: string, id: string): string { validate_nodes([{ id, roles: [] }]); return `https://${id}-server.${new URL(base_url).hostname}` }
export function role_nodes(nodes: Node_Config[], role: string): Node_Config[] { return nodes.filter(node => node.roles.includes(role)) }
export function node_listener_port(node:Node_Config):number{
    const selected=node.roles.filter(name=>["repo","api","pipeline"].includes(name))
    if(!selected.length)throw Error("The node has no HTTP role")
    const internal=node.deployment?.method==="container"&&node.deployment.site_directory?8788:node.deployment?.http_port??8788+Math.min(...selected.map(name=>roles.findIndex(role=>role.name===name)))
    if(!Number.isFinite(internal))throw Error("The node has no HTTP role")
    if(node.deployment?.method==="container"){
        const mapping=(node.deployment.ports??["127.0.0.1:8789:8788"]).find(port=>Number(port.split(":").at(-1))===internal)
        if(mapping)return Number(mapping.split(":").at(-2))
        throw Error("The container has no loopback listener mapping")
    }
    return internal
}
export function role_origin(config: { base_url: string, servers: Node_Config[] }, role: string): string | undefined {
    const node = role_nodes(config.servers, role)[0]
    return node ? node_origin(config.base_url, node.id) : undefined
}
