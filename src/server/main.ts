/*
 * Minimal persistent service entry: Git HTTP, repository polling, durable queue and child orchestration only.
 * Build/render commands are deliberately absent. Runtime changes exit 75 after the current job so the
 * service supervisor starts a fresh listener; systemd Restart=on-failure must remain enabled.
 */
import { existsSync } from "node:fs"
import { resolve } from "node:path"
import { personal_server } from "./repo/index.ts"
import { load_server_config, is_public, repository_path } from "./config/repositories.ts"
import { sync_repositories } from "./repo/git/hooks.ts"
import { start_runner, start_site_watcher } from "./pipeline/runner.ts"
import { Api_Manager } from "./api/manager.ts"
import { Api_Registration } from "./api/registration.ts"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import type { Management_Health } from "./repo/index.ts"

export function start_listener(root: string, flags: Record<string, string | boolean>, roles = ["repo", "api", "pipeline"], management?: Management_Health, environment: NodeJS.ProcessEnv = process.env): ReturnType<typeof personal_server> & { api_ready: Promise<void>, api_failure: Promise<never>, stop_runtime(): Promise<void> } {
    const legacy: Record<string, string> = JSON.parse(process.env.JAZU_REPOSITORIES_JSON ?? "{}")
    const file = resolve(root, String(flags.config ?? process.env.JAZU_SERVER_CONFIG ?? "server.json"))
    const config = existsSync(file) ? load_server_config(file, legacy) : undefined
    const repositories = config ? Object.fromEntries(Object.keys({ ...config.projects, [config.site.project]: 1 }).filter(id => is_public(config, id)).map(id => [id, repository_path(config, id)])) : legacy
    if ((process.env.ORIGIN_HMAC_SECRET ?? "").length < 32) throw new Error("Set ORIGIN_HMAC_SECRET to at least 32 random characters")
    const directory = join(config?.state_dir ?? resolve(root, ".server"), "apis"), id = management?.id ?? environment.JAZU_NODE_ID
    const registration = roles.includes("api") && id && environment.JAZU_ORIGIN ? new Api_Registration(directory, id, () => environment.JAZU_ORIGIN!, environment.ORIGIN_HMAC_SECRET!) : undefined
    const apis = roles.includes("api") ? new Api_Manager(directory, fileURLToPath(new URL("./api/child.ts", import.meta.url)), environment, registration) : undefined
    let shutdown_task: Promise<void> | undefined
    let runner: ReturnType<typeof start_runner> | undefined
    const stop_runtime = (): Promise<void> => shutdown_task ??= (async () => {
        if (management) management.ready = false
        runner?.stop()
        const closed = new Promise<void>(resolve => server.close(() => resolve()))
        server.closeAllConnections()
        await Promise.all([closed, apis?.close(), runner?.idle()])
    })()
    const server = Object.assign(personal_server({ secret: process.env.ORIGIN_HMAC_SECRET ?? "", repositories: roles.includes("repo") ? repositories : {}, port: Number(flags.port ?? 8788), host: String(flags.host ?? process.env.JAZU_LISTEN_HOST ?? "127.0.0.1"), config, apis, roles, management, engine_branch: String(flags.engine_branch ?? environment.JAZU_ENGINE_BRANCH ?? config?.site.branch ?? "master"), client_homes: join(config?.state_dir ?? resolve(root, ".server"), "client-homes") }), { api_ready: apis?.restore() ?? Promise.resolve(), api_failure: apis?.failure ?? new Promise<never>(() => {}), stop_runtime })
    void server.api_ready.catch(error => { console.error(`[api] ${error instanceof Error ? error.message : "API registration failed"}`); process.exitCode = 1; server.close(); server.closeAllConnections() })
    void server.api_failure.catch(error => { if (management) management.ready = false; console.error(`[api] ${error instanceof Error ? error.message : "API registration failed"}`); process.exitCode = 1; server.close(); server.closeAllConnections() })
    const shutdown = () => { void stop_runtime().catch(error => { console.error(`[node] ${error instanceof Error ? error.message : "Shutdown failed"}`); process.exitCode = 1 }) }
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, shutdown)
    server.on("close", () => {
        apis?.close()
        for (const signal of ["SIGINT", "SIGTERM"] as const) process.removeListener(signal, shutdown)
    })
    if (!config) { console.log(`no ${file}: push and CI/CD are disabled (read-only Git API only)`); return server }
    if (roles.includes("repo")) console.log(`hooks synced for: ${sync_repositories(config).join(", ") || "(no repositories yet)"}`)
    if (!roles.includes("pipeline") || process.env.JAZU_DISABLE_RUNNER === "1") { console.log("repository polling and CI/CD disabled for these roles"); return server }
    runner = start_runner(config, { engine_branch: typeof flags.engine_branch === "string" ? flags.engine_branch : undefined, on_restart: () => {
        watcher.close()
        server.close(() => process.exit(75))
        server.closeIdleConnections()
        // Give an in-flight Git push the same grace as git_http.ts's ten-minute backend timeout.
        setTimeout(() => process.exit(75), 10 * 60_000 + 1000).unref()
    } })
    const watcher = start_site_watcher(config, runner.busy)
    server.on("close", () => { watcher.close(); runner?.stop() })
    return server
}

export function listener_command(): void {
    const args = process.argv.slice(3)
    const flags: Record<string, string> = {}
    for (let index = 0; index < args.length; index += 2) {
        const name = args[index].replace(/^--/, "")
        if (!["root", "port", "config", "host"].includes(name) || !args[index + 1]) throw new Error(`Unknown listener argument ${args[index]}`)
        flags[name] = args[index + 1]
    }
    start_listener(resolve(flags.root ?? process.cwd()), flags)
}
