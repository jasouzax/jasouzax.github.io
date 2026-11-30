/* Runs on the managed Linux host as a standalone bundle. Tool output never enters the public response. */
import { execFile } from "node:child_process"
import { promisify, parseEnv } from "node:util"
import { existsSync, mkdirSync, openSync, closeSync, unlinkSync, realpathSync, statfsSync, cpSync, mkdtempSync, readdirSync, lstatSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { validate_nodes, type Node_Config } from "../../../shared/nodes.ts"

const execute = promisify(execFile)
export type Command = (file: string, args: string[], cwd: string, environment?: NodeJS.ProcessEnv) => Promise<string>
export const command: Command = async (file, args, cwd, environment) => {
    try { return (await execute(file, args, { cwd, encoding: "utf8", maxBuffer: 4 * 1024 * 1024, timeout: 20 * 60_000, env: { ...process.env, ...environment, GIT_TERMINAL_PROMPT: "0" } })).stdout.trim() }
    catch { throw new Error(`${file} failed; inspect the node locally for tool diagnostics`) }
}
export type Managed_Request = { operation: "status" | "update", node: Node_Config }
export type Managed_Status = { id: string, method: string, branch: string, commit: string, roles: string[], version: string, active: boolean, updated?: boolean, available_mib: number }
const capture = async (run: Command, file: string, args: string[], cwd: string) => { try { return await run(file, args, cwd) } catch { return "" } }

export function site_volume(node: Node_Config, image: string): string { return `${node.deployment!.container}-site-${image.split(":").at(-1)}` }
export const container_environment = ["ORIGIN_HMAC_SECRET", "SERVER_AGENT_SECRET", "JAZU_ORIGIN", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADMIN_SUB", "OWNER_CLAIM_HASH", "AUTH_JWT_SECRET", "WORK_FALLBACK_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]
export function container_args(node: Node_Config, image: string, environment: NodeJS.ProcessEnv = {}): string[] {
    const d = node.deployment!, name = d.container!
    const local = { id: node.id, roles: node.roles, ...(node.serve ? { serve: node.serve } : {}) }
    return ["create", "--name", name, "--init", "--restart", "unless-stopped", "--label", `jazu.node=${node.id}`, "--memory", "1g", "--cpus", "1", "--pids-limit", "512", "--mount", `type=volume,src=${site_volume(node, image)},dst=/site`, "--mount", `type=volume,src=${name}-state,dst=/site/.server`, "--mount", `type=volume,src=${name}-home,dst=/home/jazu`, ...container_environment.filter(key => environment[key] !== undefined).flatMap(key => ["--env", key]), "--env", "JAZU_LISTEN_HOST=0.0.0.0", "--env", `JAZU_NODE_ID=${node.id}`, "--env", "SERVER_ROOT=/", ...(d.ports ?? ["127.0.0.1:8789:8788"]).flatMap(port => ["--publish", port]), image, "node", ...node.roles, `--config.servers=${JSON.stringify([local])}`, ...(d.origin ? [`--config.base_url=${d.origin}`, `--JAZU_ORIGIN=${d.origin}`] : [])]
}
function stage_context(source: string): string {
    const parent = join(source, ".cache/node-update"); mkdirSync(parent, { recursive: true })
    const context = mkdtempSync(join(parent, "context-"))
    const allowed = (path: string): boolean => {
        const name = path.split(/[\\/]/).at(-1)!
        if (/^\.env|^\.dev\.vars|^\.npmrc$|\.onion$|\.tfstate|\.tfvars|\.tfplan|^server\.json$/.test(name) || [".git", ".cache", ".terraform", "node_modules"].includes(name)) return false
        if (lstatSync(path).isSymbolicLink()) throw new Error("Container source contains a symlink; refusing to include outside files")
        return true
    }
    for (const name of ["src", "shared", "engine", "desk", "cloud", "extension"]) cpSync(join(source, name), join(context, name), { recursive: true, filter: allowed })
    for (const name of ["package.json", "package-lock.json", "tsconfig.json", "Dockerfile", ".dockerignore"]) cpSync(join(source, name), join(context, name))
    mkdirSync(join(context, "build"))
    if (existsSync(join(source, "build"))) for (const dir of readdirSync(join(source, "build"), { withFileTypes: true })) if (dir.isDirectory()) {
        for (const file of readdirSync(join(source, "build", dir.name), { withFileTypes: true })) if (file.isFile() && allowed(join(source, "build", dir.name, file.name))) {
            mkdirSync(join(context, "build", dir.name), { recursive: true }); cpSync(join(source, "build", dir.name, file.name), join(context, "build", dir.name, file.name))
        }
    }
    return context
}
export async function manage_node(request: Managed_Request, run: Command = command, options: { minimum_mib?: number, wait?: () => Promise<void>, directory?: string } = {}): Promise<Managed_Status> {
    validate_nodes([request.node])
    const node = request.node, d = node.deployment
    if (!d) throw new Error("Configure servers[].deployment before managing this node")
    if (!["status", "update"].includes(request.operation)) throw new Error("Unknown node operation")
    const root = realpathSync(options.directory ?? d.directory)
    if (root === "/" || realpathSync(await run("git", ["rev-parse", "--show-toplevel"], root)) !== root) throw new Error("Deployment directory must be the root of its own Git checkout")
    const git = (...args: string[]) => run("git", args, root)
    const before = await git("rev-parse", "HEAD"), branch = await git("branch", "--show-current")
    const disk = statfsSync(root), available_mib = Math.floor(Number(disk.bavail) * Number(disk.bsize) / 1048576)
    const system = (action: string) => d.service_scope === "user" ? run("systemctl", ["--user", action, d.service!], root) : run("sudo", ["-n", "systemctl", action, d.service!], root)
    const active = async () => d.method === "script" ? (await capture(run, "systemctl", [...(d.service_scope === "user" ? ["--user"] : []), "is-active", d.service!], root)) === "active" : (await capture(run, "docker", ["inspect", "--format", "{{.State.Running}}", d.container!], root)) === "true"
    const status = async (updated = false): Promise<Managed_Status> => ({ id: node.id, method: d.method, branch: await git("branch", "--show-current"), commit: await git("rev-parse", "HEAD"), roles: node.roles, version: JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version ?? "unknown", active: await active(), available_mib, updated })
    if (request.operation === "status") return status()
    // Git worktrees have a .git file; resolve Git's own directory without assuming its layout.
    const lock_path = resolve(root, await git("rev-parse", "--git-path", "jazu-update.lock"))
    let fd: number
    try { fd = openSync(lock_path, "wx", 0o600) } catch { throw new Error("Another update holds this checkout's lock; inspect it before retrying") }
    let changed = false, stopped = false, replaced = false, backup = "", created = false, was_active = false, target_before = before
    try {
        was_active = await active()
        if (await git("status", "--porcelain", "--untracked-files=no")) throw new Error("Deployment has tracked edits; commit or resolve them before updating")
        const minimum = options.minimum_mib ?? (d.method === "container" ? 4096 : 1024)
        if (available_mib < minimum) throw new Error(`Update requires at least ${minimum} MiB free; ${available_mib} MiB available`)
        if (d.method === "script") {
            const state = await run("systemctl", [...(d.service_scope === "user" ? ["--user"] : []), "show", "--property=LoadState", "--value", d.service!], root)
            if (state !== "loaded") throw new Error("The configured systemd service is not installed")
        }
        else await run("docker", ["version", "--format", "{{.Server.Version}}"], root)
        await git("fetch", "--no-tags", "origin", d.branch)
        const tip = await git("rev-parse", "FETCH_HEAD")
        target_before = await git("rev-parse", `refs/heads/${d.branch}`)
        await git("merge-base", "--is-ancestor", target_before, tip)
        if (d.method === "script" && was_active) { await system("stop"); stopped = true }
        if (branch !== d.branch) { await git("switch", d.branch); changed = true }
        await git("merge", "--ff-only", tip); changed = true
        if (d.method === "script") {
            await run("npm", ["ci", "--no-audit", "--no-fund"], root)
            await run("npm", ["run", "build"], root)
            await system("restart"); stopped = true
        } else {
            const image = `${d.image ?? `jazu-${node.id}`}:${tip.slice(0, 12)}`, context = stage_context(root)
            const revision = await git("log", "-1", "--format=%ct", "--", "cloud")
            await run("docker", ["build", "--tag", image, "--build-arg", `JAZU_INFRA_REVISION=${revision}`, context], root)
            // Public site input is archived from Git, never from an .env or another installation's filesystem.
            const archive = join(context, "site.tar")
            await git("archive", "--format=tar", `--output=${archive}`, tip, "content", "config.json")
            // Seed via an isolated helper with the same image, without host bind mounts.
            const loader = `${d.container}-load-${process.pid}`
            await run("docker", ["create", "--name", loader, "--mount", `type=volume,src=${site_volume(node, image)},dst=/site`, "--entrypoint", "tar", image, "-xf", "/tmp/site.tar", "-C", "/site"], root)
            try { await run("docker", ["cp", archive, `${loader}:/tmp/site.tar`], root); await run("docker", ["start", "--attach", loader], root) } finally { await capture(run, "docker", ["rm", loader], root) }
            if (was_active) { await run("docker", ["stop", d.container!], root); stopped = true }
            const existing = await capture(run, "docker", ["inspect", "--format", "{{.Id}}", d.container!], root)
            if (existing) { backup = `${d.container}-previous-${process.pid}`; await run("docker", ["rename", d.container!, backup], root); replaced = true }
            const private_values = d.env_file ? parseEnv(readFileSync(d.env_file, "utf8")) : process.env
            const environment = Object.fromEntries(container_environment.filter(key => private_values[key] !== undefined).map(key => [key, private_values[key]]))
            if ((environment.SERVER_AGENT_SECRET ?? "").length < 32 || (environment.ORIGIN_HMAC_SECRET ?? "").length < 32) throw new Error("The container environment requires its node agent and origin secrets")
            await run("docker", container_args(node, image, environment), root, environment); created = true
            await run("docker", ["start", d.container!], root)
        }
        for (let attempt = 0; attempt < 15; attempt++) {
            await (options.wait ?? (() => new Promise<void>(resolve => setTimeout(resolve, 2000))))()
            if (await active()) {
                // A second observation catches immediate restart loops.
                await (options.wait ?? (() => new Promise<void>(resolve => setTimeout(resolve, 2000))))()
                if (await active()) {
                    if (d.health_url) {
                        try { const response = await fetch(d.health_url, { signal: AbortSignal.timeout(2000), redirect: "error" }); if (![200, 401].includes(response.status)) continue; await response.body?.cancel() } catch { continue }
                    }
                    if (backup) await run("docker", ["rm", backup], root)
                    return status(tip !== before)
                }
            }
        }
        throw new Error("Updated node did not stay active")
    } catch (error) {
        let rollback_failed = false
        try {
            if (d.method === "container") {
                if (created) await run("docker", ["rm", "--force", d.container!], root)
                if (replaced) await run("docker", ["rename", backup, d.container!], root)
                if (stopped && was_active) await run("docker", ["start", d.container!], root)
            }
            if (changed) {
                await git("reset", "--keep", target_before)
                if (branch !== d.branch && branch) await git("switch", branch)
                if (d.method === "script") { await run("npm", ["ci", "--no-audit", "--no-fund"], root); await run("npm", ["run", "build"], root) }
            }
            if (d.method === "script" && stopped && was_active) await system("restart")
        } catch { rollback_failed = true }
        throw new Error(`${error instanceof Error ? error.message : "Node update failed"}${rollback_failed ? "; automatic rollback failed: inspect the node before retrying" : "; previous application retained or restored"}`)
    } finally { closeSync(fd); unlinkSync(lock_path) }
}
