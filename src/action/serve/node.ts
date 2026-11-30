/* Local emulation owns a separate API supervisor and loopback origin, never the deployed node's state. */
import { once } from "node:events"
import { join, parse } from "node:path"
import { fileURLToPath } from "node:url"
import { personal_server } from "../../server/repo/index.ts"
import { Api_Manager } from "../../server/api/manager.ts"
import { start_channels } from "../../server/link/main.ts"

export async function local_origin(root: string, secret: string): Promise<{ url: URL, close(): Promise<void> }> {
    const apis = new Api_Manager(join(root, ".server/serve/apis"), fileURLToPath(new URL("../../server/api/child.ts", import.meta.url)))
    const server = personal_server({ secret, repositories: {}, apis, roles: ["repo", "api"], host: "127.0.0.1", port: 0 })
    try {
        await once(server, "listening")
        await apis.restore()
        return { url: new URL(`http://127.0.0.1:${(server.address() as { port: number }).port}`), async close() { await apis.close(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }) } }
    } catch (error) { await apis.close(); server.close(); server.closeAllConnections(); throw error }
}

export async function local_channels(root: string, origin: URL, secret: string): Promise<{ close(): void }> {
    const channels = start_channels(root, { SERVER_AGENT_SECRET: secret, JAZU_ORIGIN: origin.origin, SERVER_ROOT: parse(root).root })
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        await Promise.race([channels.ready, new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error("Local server channels did not become ready")), 15000) })])
        return channels
    } catch (error) { channels.close(); throw error }
    finally { clearTimeout(timer) }
}
