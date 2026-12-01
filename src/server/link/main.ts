import { node_mounts, watch_homes } from "../net/mounts.ts"
import { agent_url } from "../../../shared/protocol/nodes.ts"
/* The always-on Worker/file/terminal channels do not depend on Electron or a display. */
import { EventEmitter } from "node:events"
import { fileURLToPath } from "node:url"
import { Agent, type Windows_Port } from "./agent.ts"
import { Hub_Link, type Open_Socket } from "./hub.ts"
import { open_ws } from "./ws.ts"
import { sign_upgrade } from "./sign.ts"
import { parse_config } from "../config/config.ts"
import { Pty_Channel } from "../terminal/pty_channel.ts"
import { take_snapshot } from "../terminal/fastfetch.ts"
import { Api_Registry } from "../api/prototype.ts"
import { Script_Runner } from "../browser/runner.ts"
import { Site_Registry } from "../browser/sites.ts"
import type { Web } from "../browser/web.ts"

class Headless_Windows extends EventEmitter implements Windows_Port {
    list() { return [] }
    owner_of() { return -1 }
    async watch() {}
    async close() { throw new Error("Browser role required") }
    async navigate() { throw new Error("Browser role required") }
    async resize() { throw new Error("Browser role required") }
    async devtools() { throw new Error("Browser role required") }
    async input() { throw new Error("Browser role required") }
    copy() { throw new Error("Browser role required") }
    async paste() { throw new Error("Browser role required") }
    track() { throw new Error("Browser role required") }
}
export function start_channels(root: string, env: NodeJS.ProcessEnv, open: Open_Socket = open_ws): { ready: Promise<void>, failure: Promise<void>, close(): void } {
    const config = parse_config(env, root), apis = new Api_Registry(), windows = new Headless_Windows()
    class No_Browser extends EventEmitter { static keep_alive = true; static pages = []; static async close_all() { return 0 }; constructor() { super(); throw new Error("Browser role required") } }
    const runner = new Script_Runner({ root, apis, web_class: No_Browser as unknown as typeof Web, read_source: async () => { throw new Error("Browser role required") } })
    const sites = new Site_Registry({ make_web: () => { throw new Error("Browser role required") }, windows })
    const link = new Hub_Link({ url: agent_url(config.origin, env), sign: url => sign_upgrade(config.secret, url), open, app: "jazu", platform: `${process.platform}-${process.arch}`, log: line => console.log(`[node] ${line}`) })
    const pty = new Pty_Channel({ shim: fileURLToPath(new URL("../assets/pty_shim.py", import.meta.url)), helper: env.JAZU_PTY_HELPER, send: (message, to) => link.send(message, to), buffered: () => link.buffered })
    const agent = new Agent({ mounts: () => node_mounts(root, env), link, runner, windows, sites, apis, pty, fs_root: config.fs_root, snapshot: () => take_snapshot(config.fastfetch_structure), browser: false })
    const stop_homes = watch_homes(root, env, () => agent.publish_apis())
    let connected!: () => void
    const ready = new Promise<void>(resolve => { connected = resolve })
    const failure = new Promise<void>((_resolve, reject) => { link.on_refused = message => reject(new Error(message)) })
    link.on_message = message => agent.handle(message); link.on_open = () => { agent.publish_apis(); connected() }; link.on_close = () => agent.on_link_closed()
    link.start()
    return { ready, failure, close() { stop_homes(); link.stop(); pty.close_all(); void runner.shutdown() } }
}
