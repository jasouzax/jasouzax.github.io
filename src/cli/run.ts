/* Lazy action dispatch keeps Node-only commands independent of Electron and personal-server modules. */
import { readFileSync } from "node:fs"
import { once } from "node:events"
import { actions, action_def } from "./registry.ts"
import { parse_cli, type Action_Request, type Invocation } from "./parse.ts"
import { load_cli_config, type Loaded_Config, type flags } from "./config.ts"
import { process_graph, run_graph } from "./schedule.ts"
import { process_launcher } from "./schedule/process.ts"

export const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version as string
export function help_text(topic?: string): string {
    const selected = topic ? [action_def(topic)] : actions
    return [`JAZU ${version}`, "Copyright © JAZU contributors", "Usage: jazu <action> [sub-words] | -<action><modifiers> | --<action>-<modifier>", ...selected.map(action => `${action.word.padEnd(10)} -${action.letter}  --${action.word}  ${action.help}${action.modifiers.length ? `\n  ${action.modifiers.map(modifier => `${modifier.word} (-${action.letter}${modifier.letter})`).join(", ")}` : ""}`), "Global: --plan (-p), --config (-fc), --env (-fe), --cli, --detach, --yes"].join("\n")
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
    if (request.action === "help") { console.log(help_text(request.operands[0])); return }
    if (request.action === "version") { console.log(version); return }
    if (request.action === "make") {
        if (flags.watch) await (await import("../step/watch.ts")).watch_command(root, flags)
        else await (await import("../action/make.ts")).make_command(root, flags)
        return
    }
    if (request.action === "serve") {
        const server = await (await import("../action/serve.ts")).serve_command(root, flags)
        ready(server.url.origin, server.fingerprint); return
    }
    if (request.action === "cloud") { await (await import("../action/cloud.ts")).cloud_command(root, flags); return }
    if (request.action === "node") {
        await (await import("../action/node.ts")).node_command(root, flags, request.modifiers, ready); return
    }
    if (request.action === "gui") { await (await import("../action/gui.ts")).gui_command(root, flags, invocation.electron_args, ready); return }
    if (request.action === "build") { await (await import("../action/build.ts")).build_command(root, flags); return }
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
    return invocation
}
export async function run_cli(args: string[]): Promise<void> {
    if (args[0] === "native-host") { await (await import("./native_host.ts")).native_host_command(args.slice(1)); return }
    const invocation = resolve_invocation(args)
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
