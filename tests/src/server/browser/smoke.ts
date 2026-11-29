/* Real Electron acceptance of the node role through the public process scheduler. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { WebSocketServer } from "ws"
import { once } from "node:events"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parse_cli } from "../../../../src/cli/parse.ts"
import { process_graph } from "../../../../src/cli/schedule.ts"
import { load_cli_config } from "../../../../src/cli/config.ts"
import { process_launcher } from "../../../../src/cli/schedule/process.ts"

test("only the browser node role relaunches Electron on the same source entry and reaches Worker readiness", { timeout: 30000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-node-browser-")), server = new WebSocketServer({ host: "127.0.0.1", port: 0 })
    let child: Awaited<ReturnType<ReturnType<typeof process_launcher>>> | undefined
    try {
        await once(server, "listening")
        writeFileSync(join(root, "config.json"), '{"base_url":"https://example.com"}')
        writeFileSync(join(root, ".env"), `SERVER_AGENT_SECRET=${"s".repeat(40)}\nJAZU_ORIGIN=http://127.0.0.1:${(server.address() as any).port}\n`)
        const connection = once(server, "connection"), invocation = parse_cli(["node", "browser"]), loaded = await load_cli_config(invocation, root, root)
        child = await process_launcher(invocation, loaded)(process_graph(invocation)[0], new Map())
        await child.ready
        const [socket] = await connection
        assert.equal(socket.readyState, 1)
    } finally { await child?.stop(); await child?.done; for (const client of server.clients) client.terminate(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }) }
})
