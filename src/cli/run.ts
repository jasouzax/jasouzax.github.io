/* Lazy action dispatch keeps Node-only commands independent of Electron and personal-server modules. */
import { existsSync, readFileSync } from "node:fs"
import { packaged, require_source, version_details } from "./source.ts"
import { operator_arguments, run_helper, run_program } from "../action/operator.ts"
import { resolve } from "node:path"
import { actions, action_def } from "./registry.ts"
import { parse_cli, type Action_Request, type Invocation } from "./parse.ts"
import { load_cli_config, type Loaded_Config, type flags } from "./config.ts"
import { process_graph, run_graph } from "./schedule.ts"
import { process_launcher } from "./schedule/process.ts"

export const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version as string
export function help_text(topic?: string, color = Boolean(process.stdout.isTTY && !process.env.NO_COLOR)): string {
    const selected = topic ? [action_def(topic)] : actions
    const paint = (value: string) => color ? `\x1b[36;1m${value}\x1b[0m` : value
    const lines = ["┌──────────────────────────────────────────────────────────────────────┐", `│ ${`JAZU ${version} · command reference`.padEnd(68)} │`, "└──────────────────────────────────────────────────────────────────────┘", "Copyright © JAZU contributors", "Usage: node src/main.ts <action> [sub-words] [options]", "       jazu -<action><modifiers> | --<action>-<modifier>", ""]
    for (const action of selected) {
        lines.push(`${paint(action.word.padEnd(10))} -${action.letter}  --${action.word}  ${action.help}`)
        let row = "  └─ "
        for (const modifier of action.modifiers) {
            const label = `${modifier.word} (-${action.letter}${modifier.letter})`
            if (row.length + label.length > 88) { lines.push(row.replace(/, $/, "")); row = "     " }
            row += `${label}, `
        }
        if (action.modifiers.length) lines.push(row.replace(/, $/, ""))
    }
    lines.push("", "Global: --plan (-p), --config (-fc), --env (-fe), --cli, --detach, --yes", "Source only: test/build. make generates the website; build produces artifacts.", "Operator arguments: put tool-specific options after -- (e.g. test browser desk -- --headed).", "Examples: test check · test artifacts · build gui · build executable · build extension · build pack", "Maintenance: build clean/icons/extinstall · cloud keys/staging/registry/dev/database/publish/pipeline · node admin/custom", "Completion: help completion bash|zsh|fish")
    return lines.join("\n")
}

export function request_flags(request: Action_Request, invocation: Invocation, loaded?: Loaded_Config): flags {
    const flags: flags = {}
    if (invocation.options.yes) flags.yes = true
    if (loaded?.config_file) flags.config_file = loaded.config_file
    if (Object.keys(invocation.config).length) flags.config_overrides = JSON.stringify(invocation.config)
    if (loaded && request.action === "serve") Object.assign(flags, (loaded.settings as unknown as { serve?: object }).serve ?? {})
    Object.assign(flags, request.values)
    for (const modifier of request.modifiers) flags[modifier] = request.values[modifier] ?? true
    if (request.action === "serve" && request.operands[0]) {
        const match = /^(\[[a-fA-F\d:]+\]|[^:]*):(\d+)$/.exec(request.operands[0])
        if (!match) throw new Error("Serve address must be host:port or :port")
        flags.host = match[1] ? match[1].replace(/^\[|\]$/g, "") : "0.0.0.0"; flags.port = match[2]
    }
    return flags
}
export async function run_action(request: Action_Request, invocation: Invocation, root = process.cwd(), loaded?: Loaded_Config, ready: (url?: string, fingerprint?: string) => void = () => {}): Promise<void> {
    const flags = request_flags(request, invocation, loaded)
    if (["test", "build"].includes(request.action)) require_source(request.action)
    if (request.action === "help") {
        if (request.modifiers.includes("completion")) console.log((await import("./registry/completion.ts")).completion_script(request.operands[0]))
        else console.log(help_text(request.operands[0]))
        return
    }
    if (request.action === "version") { console.log(version_details()); return }
    if (request.action === "make") {
        if (flags.watch) await (await import("../step/watch.ts")).watch_command(root, flags)
        else await (await import("../action/make.ts")).make_command(root, flags)
        return
    }
    if (request.action === "serve") {
        const server = await (await import("../action/serve.ts")).serve_command(root, flags)
        ready(server.url.origin, server.fingerprint); return
    }
    if (request.action === "cloud" && request.modifiers.some(word => ["keys", "staging", "registry", "dev", "database", "publish", "pipeline", "format"].includes(word))) {
        const parsed = operator_arguments(request, flags), root = parsed.root
        const target = request.modifiers[0], args = [...request.operands, ...(request.args ?? [])]
        if (target === "keys") { const { provision_push_keys } = await import("../action/operator/push_keys.ts"); const config = JSON.parse(readFileSync(resolve(root, "config.json"), "utf8")); console.log(provision_push_keys(loaded?.env_file ?? resolve(root, ".env"), config.owner.email) ? "Generated Web Push keys." : "Existing Web Push keys preserved."); return }
        if (target === "publish") return (await import("../action/operator/publish.ts")).publish_command(root, parsed.flags)
        if (target === "pipeline") return run_helper("src/action/operator/pipeline.ts", args, root)
        if (target === "format") return run_program("terraform", ["-chdir=cloud/infra", "fmt", "-recursive"], root)
        if (target === "staging" || target === "registry") return run_helper(`cloud/infra/${target}/setup.ts`, args, root)
        return run_helper("node_modules/wrangler/bin/wrangler.js", target === "dev" ? ["dev", "--config", "cloud/infra/wrangler/local.jsonc", ...args] : ["d1", "migrations", "apply", "DB", "--local", "--config", "cloud/infra/wrangler/local.jsonc", ...args], root)
    }
    if (request.action === "node" && request.modifiers.includes("listener")) {
        const parsed = operator_arguments(request, flags)
        const server = (await import("../server/main.ts")).start_listener(parsed.root, parsed.flags)
        await server.api_ready
        return
    }
    if (request.action === "node" && request.modifiers.some(word => ["admin", "custom"].includes(word))) {
        const parsed = operator_arguments(request, flags)
        if (request.modifiers.includes("custom")) await (await import("../action/operator/api.ts")).api_command(parsed.root, parsed.words, parsed.flags)
        else await (await import("../action/operator/server.ts")).server_command(parsed.words, parsed.flags, parsed.root)
        return
    }
    if (request.action === "cloud") { await (await import("../action/cloud.ts")).cloud_command(root, flags); return }
    if (request.action === "node") {
        await (await import("../action/node.ts")).node_command(root, flags, request.modifiers, ready); return
    }
    if (request.action === "gui") { await (await import("../action/gui.ts")).gui_command(root, flags, invocation.electron_args, ready); return }
    if (request.action === "build") { await (await import("../action/build.ts")).build_command(root, flags, request); return }
    if (request.action === "test") {
        await (await import("../action/test.ts")).test_command(root, request, flags); return
    }
    throw new Error(`${request.action} is awaiting its component implementation`)
}
export function resolve_invocation(args: string[]): Invocation {
    const invocation = parse_cli(args)
    if (!invocation.actions.length && invocation.env.GOOGLE_ADMIN_SUB && Object.keys(invocation.env).length === 1) {
        invocation.actions.push({ action: "cloud", modifiers: ["force"], operands: [], values: { reset_owner: "true" } })
        invocation.options.cli = true
    }
    if (invocation.actions.some(request => request.action === "all")) {
        const root = resolve(String(invocation.actions.find(request => request.action === "all")?.values.root ?? process.cwd()))
        const source = !packaged && existsSync(resolve(root, "tests")) && existsSync(resolve(root, "COMPONENTS.md"))
        const action = (name: string, modifiers: string[] = []): Action_Request => ({ action: name, modifiers, operands: [], values: { root, ...(["serve", "gui"].includes(name) ? { host_login: "true" } : {}) } })
        invocation.actions = invocation.actions.flatMap(request => request.action !== "all" ? [request] : [
            ...(source ? [action("test")] : []), action("make", ["watch"]), action("serve"),
            ...(existsSync(resolve(root, invocation.options.env ?? ".env")) ? [action("cloud")] : []), action("node", ["repo", "api", "pipeline", "browser"]),
            ...(source ? [action("build")] : []), action("gui"),
        ])
        if (!source && !invocation.options.plan) console.log("[all] Skipped source-only test/build actions (compiled application or no source checkout).")
        if (!existsSync(resolve(root, invocation.options.env ?? ".env")) && !invocation.options.plan) console.log("[all] Skipped cloud setup: no local .env inputs.")
    }
    return invocation
}
export async function run_cli(args: string[]): Promise<void> {
    if (args[0] === "native-host") { await (await import("./native_host.ts")).native_host_command(args.slice(1)); return }
    const invocation = resolve_invocation(args)
    for (const request of invocation.actions) if (["test", "build"].includes(request.action)) require_source(request.action)
    if (invocation.actions.length === 1 && ["help", "version"].includes(invocation.actions[0].action) && !invocation.options.plan) { await run_action(invocation.actions[0], invocation); return }
    const graph = process_graph(invocation)
    if (invocation.options.plan) {
        console.log(JSON.stringify({ actions: invocation.actions.map(request => ({ action: request.action, modifiers: request.modifiers })), processes: graph.map(node => ({ id: node.id, label: node.label, action: node.request.action, kind: node.kind, needs: node.needs, target: node.target })) }, null, 2)); return
    }
    if (!invocation.actions.length) throw new Error("The restricted desktop is awaiting its component implementation; use jazu help")
    const loaded = await load_cli_config(invocation)
    const disabling = graph.filter(node => node.request.action === "node" && node.request.modifiers.includes("disable") && node.request.modifiers.length === 1)
    if (disabling.length && !invocation.options.yes) {
        if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error("Full node disabling requires confirmation; pass --yes to preserve data and disable the selected node")
        const { createInterface } = await import("node:readline/promises")
        const prompt = createInterface({ input: process.stdin, output: process.stdout })
        try {
            const answer = await prompt.question(`Disable ${disabling.map(node => node.target).join(", ")} and remove local access settings? Node data will be preserved. [y/N] `)
            if (!/^y(?:es)?$/i.test(answer.trim())) throw Error("Node disabling cancelled")
            invocation.options.yes = true
        } finally { prompt.close() }
    }
    const controller = new AbortController(), stop = () => controller.abort()
    process.once("SIGINT", stop); process.once("SIGTERM", stop)
    try {
        const result = await run_graph(graph, process_launcher(invocation, loaded), { detach: invocation.options.detach, signal: controller.signal })
        if (result.code) { const error = Object.assign(new Error(result.code === 130 ? "Actions interrupted" : "One or more actions failed"), { code: result.code }); throw error }
    } finally { process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop) }
}
