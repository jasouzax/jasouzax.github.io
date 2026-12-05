/* Select local node roles without importing Electron; only browser relaunches the common entry in Electron. */
import { hostname } from "node:os"
import { validate_source_metadata } from "./node/source_metadata.ts"
import { once } from "node:events"
import { spawn, execFileSync } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { load_config } from "../../shared/config.ts"
import { roles, select_roles } from "../server/role.ts"
import type { flags } from "../cli/config.ts"
import { electron_command } from "../cli/electron.ts"
import { readFileSync } from "node:fs"
import { node_lifetime } from "./node/lifetime.ts"

export async function node_command(root: string, flags: flags, requested: string[], ready: () => void = () => {}): Promise<void> {
    const config = await load_config(root, { file: flags.config_file ? String(flags.config_file) : undefined, overrides: flags.config_overrides ? JSON.parse(String(flags.config_overrides)) : undefined })
    if (requested.includes("new")) return (await import("./node/new.ts")).new_command(root,flags,config)
    if (requested.includes("disable")) return (await import("./node/disable.ts")).disable_command(root, flags, config.servers, requested)
    if (flags.node_selected || requested.some(name => ["go", "update"].includes(name))) {
        const roles = requested.filter(name => !["go", "update"].includes(name))
        if (roles.length && !flags.config_file) throw new Error("Role editing requires an authored config.json file")
        const { manage_command } = await import("./node/manage.ts")
        const status = await manage_command(config.servers, flags.node_selected ? String(flags.node_target) : process.env.JAZU_NODE_ID, requested.includes("update") || roles.length ? "update" : "status", Boolean(flags.node_selected), roles)
        if (roles.length) {
            const node=await(await import("./node/catalog.ts")).persist_node_roles(String(flags.config_file),status.id,status.roles)
            await(await import("./node/enroll.ts")).enroll_node_cloud(root,flags,node)
        }
        console.log(JSON.stringify(status, null, 2)); return
    }
    const id = process.env.JAZU_NODE_ID ?? String(flags.node_target ?? hostname().toLowerCase()), selected = select_roles(config.servers, id, requested)
    if (selected.includes("people")) throw new Error("The people service is not implemented; select the available node roles explicitly")
    const environment: NodeJS.ProcessEnv = { ...process.env, JAZU_NODE_ID: id, JAZU_NODE_ROLES: selected.join(","), JAZU_ORIGIN: process.env.JAZU_ORIGIN ?? new URL(config.base_url).origin }
    if ((environment.SERVER_AGENT_SECRET ?? "").length < 32) throw new Error("Set SERVER_AGENT_SECRET to at least 32 characters for the node's Worker link")
    let server: ReturnType<typeof import("../server/main.ts").start_listener> | undefined, channels: { close(): void, failure: Promise<void> } | undefined, lan: import("./serve.ts").Serve_Handle | undefined
    let browser: ReturnType<typeof spawn> | undefined
    const descriptor = config.servers.find(node => node.id === id)
    let commit = "unknown"
    try { commit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: fileURLToPath(new URL("../../", import.meta.url)), encoding:"utf8", stdio:["ignore","pipe","ignore"]}).trim() } catch { try { const metadata=JSON.parse(readFileSync(new URL("../../package.json",import.meta.url),"utf8")).jazu_build?.source;validate_source_metadata(metadata);commit=metadata.commit } catch {} }
    const lifetime = node_lifetime()
    const health = { id, commit, roles: selected, ready: false }, mark_ready = () => { if (!lifetime.stopping) { health.ready = true; ready() } }
    try {
        const http_roles = selected.filter(name => ["repo", "api", "pipeline"].includes(name))
        if (http_roles.length||process.env.JAZU_HTTP_PORT) {
            const port = Number(process.env.JAZU_HTTP_PORT??8788 + Math.min(...http_roles.map(name => roles.findIndex(role => role.name === name))))
            server = (await import("../server/main.ts")).start_listener(root, { ...flags, port: flags.port ?? String(port), ...(descriptor?.deployment || process.env.JAZU_ENGINE_BRANCH ? { engine_branch: descriptor?.deployment?.branch ?? process.env.JAZU_ENGINE_BRANCH! } : {}) }, http_roles, health, environment)
            await Promise.race([Promise.all([server.listening ? Promise.resolve() : once(server, "listening"), server.api_ready]), lifetime.stopped])
            if (lifetime.stopping) return
        }
        if (descriptor?.serve) {
            const { serve_command } = await import("./serve.ts")
            lan = await serve_command(root, { ...flags, ...config.serve, ...descriptor.serve, ...(descriptor.serve.onion ? {tor:descriptor.serve.onion} : {}), port: String(descriptor.serve.port ?? config.serve.port) })
            if (lifetime.stopping) return
            console.log(`Node ${id} LAN site: ${lan.url.origin}; cloud data remains separate`)
        }
        if (selected.includes("browser")) {
            const executable = process.versions.electron ? process.execPath : createRequire(import.meta.url)("electron") as string
            const env: NodeJS.ProcessEnv = { ...environment, JAZU_NODE_PROCESS: "1", JAZU_NODE_ROOT: root }
            delete env.ELECTRON_RUN_AS_NODE; delete env.JAZU_PROCESS_WORKER
            const command = electron_command(executable, [fileURLToPath(new URL("../main.ts", import.meta.url))], env)
            const child = spawn(command.executable, command.args, { cwd: root, env, stdio: ["ignore", "inherit", "inherit", "ipc"], windowsHide: true })
            browser = child
            child.on("message", (message: any) => { if (message?.type === "ready") mark_ready() })
            const result = await Promise.race([once(child, "exit"), lifetime.stopped, server?.api_failure ?? new Promise<never>(() => {})])
            if (result && result[0] !== 0) throw new Error(`Browser role exited ${result[0]}`)
        } else {
            channels = (await import("../server/link/main.ts")).start_channels(root, environment)
            mark_ready()
            await Promise.race([lifetime.stopped, channels.failure, server?.api_failure ?? new Promise<never>(() => {})])
        }
    } finally {
        health.ready = false
        lifetime.close()
        if (browser && browser.exitCode === null && browser.signalCode === null) {
            const child = browser, exited = once(child, "exit").catch(() => {})
            const timer = setTimeout(() => child.kill("SIGKILL"), 3000)
            child.kill(); await exited; clearTimeout(timer)
        }
        channels?.close(); await lan?.close(); server?.close(); server?.closeAllConnections()
    }
}
