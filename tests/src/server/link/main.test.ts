/* The production ws adapter dials a synthetic Worker and answers filesystem requests without Electron. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { WebSocketServer } from "ws"
import { createServer } from "node:http"
import { once } from "node:events"
import { mkdtempSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { start_channels } from "../../../../src/server/link/main.ts"
import { verify_origin } from "../../../../shared/sign.ts"

test("headless channels sign the Worker connection and keep files available while browser operations are refused", { timeout: 15000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-node-link-")), secret = "s".repeat(40), server = new WebSocketServer({ host: "127.0.0.1", port: 0 })
    await once(server, "listening"); writeFileSync(join(root, "fixture.txt"), "headless file")
    const connection = once(server, "connection")
    let channels: ReturnType<typeof start_channels> | undefined
    try {
        channels = start_channels(root, { SERVER_AGENT_SECRET: secret, JAZU_ORIGIN: `http://127.0.0.1:${(server.address() as any).port}`, SERVER_ROOT: root })
        const [socket, upgrade] = await connection
        assert(await verify_origin(new Request(`http://127.0.0.1${upgrade.url}`, { headers: new Headers(upgrade.headers as Record<string, string>) }), secret, new Map()))
        const messages: any[] = []; socket.on("message", (bytes: import("ws").RawData) => messages.push(JSON.parse(String(bytes))))
        socket.send(JSON.stringify({ t: "viewers", count: 1 }))
        socket.send(JSON.stringify({ t: "fs", id: 1, peer: "test-page", op: "read", path: join(root, "fixture.txt").replace(/\\/g, "/"), offset: 0, length: 100 }))
        socket.send(JSON.stringify({ t: "site_open", peer: "test-page", key: "browser", url: "https://example.com" }))
        const deadline = Date.now() + 5000
        while (!messages.some(message => message.t === "fs_ok") || !messages.some(message => message.t === "auto_error")) { assert(Date.now() < deadline, JSON.stringify(messages)); await new Promise(resolve => setTimeout(resolve, 10)) }
        assert.equal(Buffer.from(messages.find(message => message.t === "fs_ok").result.data, "base64").toString(), "headless file")
        assert.match(messages.find(message => message.t === "auto_error").message, /browser role/)
    } finally { channels?.close(); for (const client of server.clients) client.terminate(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }) }
})


test("a real Worker upgrade conflict rejects headless startup with the holder's name", async () => {
    const server = createServer(), root = mkdtempSync(join(tmpdir(), "jazu-node-conflict-"))
    server.on("upgrade", (_request, socket) => { const body = JSON.stringify({ error: { message: "Exclusive role people is held by node home" } }); socket.end(`HTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`) })
    server.listen(0, "127.0.0.1"); await once(server, "listening")
    let channels: ReturnType<typeof start_channels> | undefined
    try {
        channels = start_channels(root, { SERVER_AGENT_SECRET: "s".repeat(40), JAZU_ORIGIN: `http://127.0.0.1:${(server.address() as any).port}`, SERVER_ROOT: root })
        await assert.rejects(channels.failure, /people.*home/)
    } finally { channels?.close(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }) }
})
