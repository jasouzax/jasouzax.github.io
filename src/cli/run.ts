/* Lazy action dispatch keeps Node-only commands independent of Electron and personal-server modules. */
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { actions, action_def } from "./registry.ts"
import { parse_cli, type Action_Request, type Invocation } from "./parse.ts"
import { run_npm } from "./process.ts"
import { load_cli_config, action_environment, with_environment, type Loaded_Config, type flags } from "./config.ts"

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
export async function run_action(request: Action_Request, invocation: Invocation, root = process.cwd(), loaded?: Loaded_Config): Promise<void> {
    const flags = request_flags(request, invocation, loaded)
    if (request.action === "help") { console.log(help_text(request.operands[0])); return }
    if (request.action === "version") { console.log(version); return }
    if (request.action === "make") {
        if (flags.watch) await (await import("../step/watch.ts")).watch_command(root, flags)
        else await (await import("../action/make.ts")).make_command(root, flags)
        return
    }
    if (request.action === "serve") { await (await import("../step/serve.ts")).serve_command(root, flags); return }
    if (request.action === "cloud") { await (await import("../step/cloud.ts")).cloud_command(root, { ...flags, ...(flags.plan ? { preflight: true } : {}) }); return }
    if (request.action === "node") { (await import("../../server/main.ts")).start_listener(root, flags); return }
    if (request.action === "gui") { await (await import("../step/app.ts")).app_command(root, { ...flags, kiosk: invocation.electron_args.includes("--kiosk") }); return }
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
    if (invocation.options.plan) {
        console.log(JSON.stringify({ actions: invocation.actions.map((request, index) => ({ id: index + 1, action: request.action, modifiers: request.modifiers, needs: action_def(request.action).needs.filter(name => invocation.actions.some(item => item.action === name)) })) }, null, 2)); return
    }
    if (!invocation.actions.length) throw new Error("The restricted desktop is awaiting its component implementation; use jazu help")
    const loaded = await load_cli_config(invocation)
    const inherited = { ...process.env }
    for (const request of invocation.actions) await with_environment(action_environment(request.action, loaded, invocation.env, inherited), () => run_action(request, invocation, loaded.root, loaded))
}
