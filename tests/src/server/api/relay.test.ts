import { test } from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { createHash } from "node:crypto"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Api_Relay } from "../../../../src/server/api/relay.ts"
import { Runtime_API } from "../../../../src/server/api/runtime.ts"
import type { Api_Call } from "../../../../shared/api/types.ts"

class Socket extends EventEmitter {
    bufferedAmount = 0
    readyState = 1
    sent: any[] = []
    send(text: string) { this.sent.push(JSON.parse(text)) }
    close() { if (this.readyState === 3) return; this.readyState = 3; this.emit("close") }
    receive(value: unknown) { this.emit("message", JSON.stringify(value), false) }
}
async function until(done: () => boolean): Promise<void> {
    for (let i = 0; i < 100; i++) { if (done()) return; await new Promise<void>(resolve => setImmediate(resolve)) }
    assert(done(), "relay did not settle")
}
test("live relay pushes history and changes through current token policy without idle reads", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-relay-")), token = "service-credential"
    const api = new Runtime_API({ id: "relay", version: 1, access: "token", tokens: [{ hash: createHash("sha256").update(token).digest("hex"), scopes: [] }] }, root)
    const channel = api.channel("events"); api.stream("/events", () => channel); api.seal()
    const socket = new Socket(), requests: Api_Call[] = []
    const relay = new Api_Relay(api.streams, async call => { requests.push(call); return api.dispatch(call) }, "relay", 1, "https://example.com", "k".repeat(40), (url, headers) => {
        assert(url.startsWith("wss://example.com/api/_/live/relay/v1/")); assert.equal(headers["x-jazu-client"], "api-live-producer")
        assert(!url.includes(token)); queueMicrotask(() => socket.emit("open")); return socket
    })
    try {
        const call: Api_Call = { method: "GET", path: "/events", query: {}, headers: { authorization: `Bearer ${token}` }, actor: { owner: false }, ip: "local", request_id: "open" }
        const opened = await api.dispatch(call), stream = await relay.watch(call, opened.stream!)
        channel.emit({ n: 1 })
        assert.equal(requests.length, 0)
        socket.receive({ type: "attach", cap: stream.id, cursor: stream.cursor })
        await until(() => socket.sent.some(frame => frame.type === "events"))
        assert.deepEqual(socket.sent.find(frame => frame.type === "events").events[0].data, { n: 1 })
        const idle = requests.length
        await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(requests.length, idle)
        api.config.tokens = []
        channel.emit({ confidential: true })
        await until(() => socket.sent.some(frame => frame.type === "closed"))
        assert.equal(socket.sent.filter(frame => frame.type === "events").length, 1)
        assert(!JSON.stringify(socket.sent).includes(token))
        assert.equal(api.streams.connections.size, 0)
    } finally { relay.close(); api.close(); rmSync(root, { recursive: true, force: true }) }
})

test("a slow producer disconnects and releases stream capabilities", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-relay-slow-")), api = new Runtime_API({ id: "slow", version: 1, access: "public" }, root)
    const channel = api.channel("events"); api.stream("/events", () => channel); api.seal()
    const socket = new Socket(), relay = new Api_Relay(api.streams, call => api.dispatch(call), "slow", 1, "https://example.com", "k".repeat(40), () => { queueMicrotask(() => socket.emit("open")); return socket })
    try {
        const call: Api_Call = { method: "GET", path: "/events", query: {}, headers: {}, actor: { owner: false }, ip: "local", request_id: "open" }
        const opened = await api.dispatch(call), stream = await relay.watch(call, opened.stream!)
        socket.bufferedAmount = 600 * 1024
        channel.emit("hello"); socket.receive({ type: "attach", cap: stream.id, cursor: stream.cursor })
        await until(() => socket.readyState === 3)
        assert.equal(api.streams.connections.size, 0)
        assert.equal(socket.sent.length, 0)
    } finally { relay.close(); api.close(); rmSync(root, { recursive: true, force: true }) }
})

test("one producer delivery fans out to authorized capabilities and excludes a revoked subscriber", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-relay-fanout-")), tokens = ["first-service-token", "second-service-token"]
    const api = new Runtime_API({ id: "fanout", version: 1, access: "token", tokens: tokens.map(token => ({ hash: createHash("sha256").update(token).digest("hex"), scopes: [] })) }, root)
    const channel = api.channel("events"); api.stream("/events", () => channel); api.seal()
    const socket = new Socket(), relay = new Api_Relay(api.streams, call => api.dispatch(call), "fanout", 1, "https://example.com", "k".repeat(40), () => { queueMicrotask(() => socket.emit("open")); return socket })
    try {
        const streams = []
        for (const token of tokens) {
            const call: Api_Call = { method: "GET", path: "/events", query: {}, headers: { authorization: `Bearer ${token}` }, actor: { owner: false }, ip: "local", request_id: crypto.randomUUID() }
            streams.push(await relay.watch(call, (await api.dispatch(call)).stream!))
        }
        channel.emit({ shared: true })
        for (const stream of streams) socket.receive({ type: "attach", cap: stream.id, cursor: stream.cursor })
        await until(() => socket.sent.some(frame => frame.type === "events"))
        const initial = socket.sent.filter(frame => frame.type === "events")
        assert.equal(initial.length, 1)
        assert.deepEqual(initial[0].caps.sort(), streams.map(stream => stream.id).sort())
        api.config.tokens = api.config.tokens!.slice(1)
        channel.emit({ private: true })
        await until(() => socket.sent.filter(frame => frame.type === "events").length === 2)
        const last = socket.sent.filter(frame => frame.type === "events").at(-1)
        assert.deepEqual(last.caps, [streams[1].id])
        assert.deepEqual(last.events[0].data, { private: true })
        assert.equal(api.streams.connections.size, 1)
    } finally { relay.close(); api.close(); rmSync(root, { recursive: true, force: true }) }
})

test("immediate replay waits for the previous producer's close handshake", async () => {
    class Closing_Socket extends Socket {
        close() { if (this.readyState === 1) this.readyState = 2 }
        finish() { this.readyState = 3; this.emit("close") }
    }
    const root = mkdtempSync(join(tmpdir(), "jazu-relay-reconnect-")), api = new Runtime_API({ id: "reconnect", version: 1, access: "public" }, root)
    const channel = api.channel("events"); api.stream("/events", () => channel); api.seal()
    const sockets: Closing_Socket[] = []
    const relay = new Api_Relay(api.streams, call => api.dispatch(call), "reconnect", 1, "https://example.com", "k".repeat(40), () => { const socket = new Closing_Socket(); sockets.push(socket); queueMicrotask(() => socket.emit("open")); return socket })
    try {
        const call: Api_Call = { method: "GET", path: "/events", query: {}, headers: {}, actor: { owner: false }, ip: "local", request_id: "open" }
        const first = await relay.watch(call, (await api.dispatch(call)).stream!)
        api.streams.drop(first.id)
        assert.equal(sockets[0].readyState, 2)
        const next = relay.watch(call, (await api.dispatch(call)).stream!)
        await new Promise<void>(resolve => setImmediate(resolve)); assert.equal(sockets.length, 1)
        sockets[0].finish()
        await next
        assert.equal(sockets.length, 2)
        assert.equal(api.streams.connections.size, 1)
    } finally { relay.close(); for (const socket of sockets) socket.finish(); api.close(); rmSync(root, { recursive: true, force: true }) }
})
