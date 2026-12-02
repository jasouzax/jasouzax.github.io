/* Local emulation owns a separate API supervisor and loopback origin, never the deployed node's state. */
import { once } from "node:events"
import { join, parse } from "node:path"
import { fileURLToPath } from "node:url"
import { personal_server } from "../../server/repo/index.ts"
import { Api_Manager } from "../../server/api/manager.ts"
import { start_channels } from "../../server/link/main.ts"
import { local_browser } from "./browser.ts"
import { terminal_helper } from "./terminal.ts"
import { existsSync } from "node:fs"
import { hash_token, load_server_config, make_token } from "../../server/config/repositories.ts"
import { start_runner } from "../../server/pipeline/runner.ts"
import { sync_repositories } from "../../server/repo/git/hooks.ts"
import { Api_Registration } from "../../server/api/registration.ts"

export async function local_origin(root: string, secret: string): Promise<{ url: URL, repository_auth?: string, activate(origin: URL): Promise<void>, close(): Promise<void> }> {
    const file = join(root, ".server/serve/server.json"), config = existsSync(file) ? load_server_config(file) : undefined
    const token = config ? make_token() : undefined
    if (config && token) config.collaborators["jazu-local-owner"] = { role: "owner", token_hash: hash_token(token) }
    const environment = { ORIGIN_HMAC_SECRET: secret, JAZU_ORIGIN: "" }
    const directory = join(root, ".server/serve/apis")
    const registration = new Api_Registration(directory, "personal", () => environment.JAZU_ORIGIN, secret)
    const apis = new Api_Manager(directory, fileURLToPath(new URL("../../server/api/child.ts", import.meta.url)), environment, registration)
    const server = personal_server({ secret, repositories: {}, apis, config, local_owner: true, roles: ["repo", "api", "pipeline"], host: "127.0.0.1", port: 0 })
    let runner: ReturnType<typeof start_runner> | undefined
    const controller = new AbortController()
    try {
        await once(server, "listening")
        if (config) { sync_repositories(config); runner = start_runner(config, { offline: true, runtime: { directory: fileURLToPath(new URL("../../../", import.meta.url)), signal: controller.signal } }) }
        return { url: new URL(`http://127.0.0.1:${(server.address() as { port: number }).port}`), ...(token ? { repository_auth: `Basic ${Buffer.from(`jazu-local-owner:${token}`).toString("base64")}` } : {}), async activate(origin) { environment.JAZU_ORIGIN = origin.origin; await apis.restore() }, async close() { runner?.stop(); controller.abort(); await runner?.idle(); await apis.close(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }) } }
    } catch (error) { runner?.stop(); controller.abort(); await runner?.idle(); await apis.close(); server.close(); server.closeAllConnections(); throw error }
}

export async function local_channels(root: string, origin: URL, secret: string, browser = false): Promise<{ close(): void | Promise<void> }> {
    if (browser) return local_browser(root, origin, secret)
    const channels = start_channels(root, { SERVER_AGENT_SECRET: secret, JAZU_ORIGIN: origin.origin, SERVER_ROOT: parse(root).root, JAZU_PTY_HELPER: await terminal_helper(root) })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        await Promise.race([channels.ready, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Local server channels did not become ready")), 15000) })])
        return channels
    } catch (error) { channels.close(); throw error }
    finally { clearTimeout(timer) }
}
