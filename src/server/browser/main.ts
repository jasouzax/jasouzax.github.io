import { node_mounts, watch_homes } from "../net/mounts.ts"
import { agent_url } from "../../../shared/protocol/nodes.ts"
/*
 * Electron entry of the Pi agent: builds the collaborators once and connects them to the Worker.
 *
 * Entities
 *   main   reads server/.env, creates the window registry, script runner, API registry, terminals, sites and the Agent, then dials the Worker
 *
 * Limits
 *   Holds no logic of its own: every rule lives in the module it composes, so this file is the one place that needs Electron to run.
 *   The agent has to outlive every window (Web.keep_alive): pages come and go while scripts run.
 */
import { app } from "electron"
import * as path from "path"
import { Auto_Start } from "./autostart.ts"
import { Agent } from "../link/agent.ts"
import { Api_Registry } from "../api/prototype.ts"
import { parse_config } from "../config/config.ts"
import { take_snapshot } from "../terminal/fastfetch.ts"
import { read_text } from "../terminal/fs_channel.ts"
import { Hub_Link } from "../link/hub.ts"
import { open_ws } from "../link/ws.ts"
import { Pty_Channel } from "../terminal/pty_channel.ts"
import { Script_Runner } from "./runner.ts"
import { sign_upgrade } from "../link/sign.ts"
import { Site_Registry } from "./sites.ts"
import { Web } from "./web.ts"
import { Window_Registry } from "./windows.ts"
import { protocol_version } from "../../../shared/protocol/wire.ts"
import { fileURLToPath } from "node:url"

Web.keep_alive = true

export async function start_browser(root = process.cwd()): Promise<void> {
    await app.whenReady()
    const config = parse_config(process.env, root)
    const log = (line: string) => console.log(`[server] ${line}`)
    const assets = fileURLToPath(new URL("../assets/", import.meta.url))
    const windows = new Window_Registry(fileURLToPath(new URL("../", import.meta.url)))
    const apis = new Api_Registry()
    const runner = new Script_Runner({ read_source: script_path => read_text(config.fs_root, script_path), web_class: Web, apis, root, autostart: new Auto_Start(path.join(process.env.JAZU_BROWSER_STATE ?? path.join(root, ".server", "browser"), "autostart.json")) })
    runner.on("web", (script_path: string, web: Web) => windows.track(script_path, web))
    const sites = new Site_Registry({ make_web: url => new Web(url), windows })
    const link = new Hub_Link({
        url: agent_url(config.origin, process.env),
        sign: url => sign_upgrade(config.secret, url),
        open: open_ws,
        app: "jazu-server",
        platform: `${process.platform}-${process.arch}`,
        log,
    })
    const pty = new Pty_Channel({ shim: path.join(assets, "pty_shim.py"), helper: process.env.JAZU_PTY_HELPER, send: (message, to) => link.send(message, to), buffered: () => link.buffered })
    const agent = new Agent({ mounts: () => node_mounts(root, process.env), link, runner, windows, sites, apis, pty, fs_root: config.fs_root, snapshot: () => take_snapshot(config.fastfetch_structure) })
    link.on_message = message => agent.handle(message)
    let connected!: () => void, connected_once = false
    const ready = new Promise<void>((resolve, reject) => { connected = resolve; link.on_refused = message => { if (connected_once) { log(message); app.exit(1) }; reject(new Error(message)) } })
    const stop_homes = watch_homes(root, process.env, () => agent.publish_apis())
    app.once("before-quit", stop_homes)
    link.on_open = () => { connected_once = true; agent.publish_apis(); connected() }
    link.on_close = () => agent.on_link_closed()
    app.on("before-quit", () => { link.stop(); pty.close_all(); void runner.shutdown(); void sites.close_all() })
    link.start()
    await runner.restore()
    await ready
    log(`agent (protocol ${protocol_version}) for ${config.origin}, file system root ${config.fs_root}`)
}

export function launch_browser(): void {
    process.on("message", (message: any) => { if (message?.type === "shutdown") app.quit() })
    process.once("disconnect", () => app.quit())
    process.once("SIGTERM", () => app.quit())
    void start_browser(process.env.JAZU_NODE_ROOT).then(() => process.send?.({ type: "ready" })).catch(error => {
    console.error("[server] failed to start:", error instanceof Error ? error.message : error)
    app.exit(1)
}) }
