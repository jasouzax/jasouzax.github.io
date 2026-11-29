/* Lazy action dispatch keeps Node-only commands independent of Electron and personal-server modules. */
import { readFileSync } from "node:fs"
import { once } from "node:events"
import { actions, action_def } from "./registry.ts"
import { parse_cli, type Action_Request, type Invocation } from "./parse.ts"
import { run_npm } from "./process.ts"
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
export async function run_action(request: Action_Request, invocation: Invocation, root = process.cwd(), loaded?: Loaded_Config, ready: (url?: string) => void = () => {}): Promise<void> {
    const flags = request_flags(request, invocation, loaded)
    if (request.action === "help") { console.log(help_text(request.operands[0])); return }
    if (request.action === "version") { console.log(version); return }
    if (request.action === "make") {
        if (flags.watch) await (await import("../step/watch.ts")).watch_command(root, flags)
        else await (await import("../action/make.ts")).make_command(root, flags)
        return
    }
    if (request.action === "serve") {
        const server = await (await import("../step/serve.ts")).serve_command(root, flags)
        if (!server.listening) await once(server, "listening")
        ready(`http://127.0.0.1:${(server.address() as { port: number }).port}`); return
    }
    if (request.action === "cloud") { await (await import("../step/cloud.ts")).cloud_command(root, { ...flags, ...(flags.plan ? { preflight: true } : {}) }); return }
    if (request.action === "node") {
        if (request.modifiers.some(word => ["new", "go", "disable", "update"].includes(word))) throw new Error("Node management is awaiting its component implementation")
        const server = (await import("../../server/main.ts")).start_listener(root, flags)
        if (!server.listening) await once(server, "listening")
        ready(); return
    }
    if (request.action === "gui") { await (await import("../step/app.ts")).app_command(root, { ...flags, kiosk: invocation.electron_args.includes("--kiosk") }, ready); return }
    if (request.action === "build" && flags.extension) { (await import("../step/ext.ts")).ext_command(root); return }
    if (request.action === "test") {
        const category = request.modifiers[0]
        if (category === "ts") return run_npm(["run", "types"], root)
        if (category === "engine" || category === "content") await run_npm(["run", `test:${category}`], root)
        else if (category === "icon") { await (await import("../tools/icons.ts")).icons_audit(root, flags); return }
        else if (category === "components") throw new Error("The components test is not implemented yet")
        else { await run_npm(["run", "types"], root); await run_npm(["test"], root) }
        if (category !== "engine") await (await import("../step/test.ts")).check_command(root, flags)
        return
    }
    throw new Error(`${request.action} is awaiting its component implementation`)
}
export async function run_cli(args: string[]): Promise<void> {
    const invocation = parse_cli(args)
    const graph = process_graph(invocation)
    if (invocation.options.plan) {
        console.log(JSON.stringify({ actions: invocation.actions.map(request => ({ action: request.action, modifiers: request.modifiers })), processes: graph.map(node => ({ id: node.id, label: node.label, action: node.request.action, kind: node.kind, needs: node.needs, target: node.target })) }, null, 2)); return
    }
    if (!invocation.actions.length) throw new Error("The restricted desktop is awaiting its component implementation; use jazu help")
    const loaded = await load_cli_config(invocation)
    const controller = new AbortController(), stop = () => controller.abort()
    process.once("SIGINT", stop); process.once("SIGTERM", stop)
    try {
        const result = await run_graph(graph, process_launcher(invocation, loaded), { detach: invocation.options.detach, signal: controller.signal })
        if (result.code) { const error = Object.assign(new Error(result.code === 130 ? "Actions interrupted" : "One or more actions failed"), { code: result.code }); throw error }
    } finally { process.removeListener("SIGINT", stop); process.removeListener("SIGTERM", stop) }
}
