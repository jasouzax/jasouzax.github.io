import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"
import { fileURLToPath } from "node:url"
import { validate_native_reload } from "./reattachment_pty.ts"

test("reload retains a real PTY pid, shell variable, output and exit code", { skip: process.platform === "win32" && "requires a POSIX PTY" }, async () => {
    await validate_native_reload(readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8"), fileURLToPath(new URL("../../shared/host/main.ts", import.meta.url)))
})

type Message = Record<string, any>
function event() {
    const listeners: ((...args: any[]) => unknown)[] = []
    return { addListener: (listener: (...args: any[]) => unknown) => listeners.push(listener), emit: (...args: any[]) => Promise.all(listeners.map(listener => listener(...args))) }
}
function browser() {
    const onConnect = event(), onRemoved = event(), hosts: any[] = [], timers = new Map<number, () => void>()
    let timer = 0
    const chrome = { tabs: { onRemoved }, runtime: {
        onConnect, getURL: (path: string) => path, getManifest: () => ({ version: "test" }),
        connectNative: () => {
            const host = { onMessage: event(), onDisconnect: event(), sent: [] as Message[], closed: false,
                postMessage(message: Message) { this.sent.push(message) }, disconnect() { this.closed = true; void this.onDisconnect.emit() } }
            hosts.push(host); return host
        },
    } }
    vm.runInNewContext(readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8"), {
        chrome, fetch: async () => ({ json: async () => ["http://localhost:8080", "http://localhost:8081"] }),
        setTimeout: (callback: () => void, delay: number) => { assert.equal(delay, 30000); timers.set(++timer, callback); return timer }, clearTimeout: (id: number) => timers.delete(id),
    })
    const connect = (tab = 1, origin = "http://localhost:8080", frameId = 0) => {
        const messages: Message[] = [], onMessage = event(), onDisconnect = event()
        const port = { name: "jazu-desk", sender: { tab: { id: tab }, origin, frameId }, onMessage, onDisconnect, postMessage: (message: Message) => messages.push(JSON.parse(JSON.stringify(message))) }
        void onConnect.emit(port)
        return { messages, send: (message: Message) => onMessage.emit(message), disconnect: () => onDisconnect.emit() }
    }
    return { hosts, connect, onRemoved, timers, expire: () => { for (const callback of [...timers.values()]) callback() } }
}

test("reload reuses only its tab/origin host and replays output before continuing live input", async () => {
    const b = browser(), first = b.connect()
    await first.send({ type: "hello" })
    const host = b.hosts[0]
    await host.onMessage.emit({ type: "host_ready", user: "test" })
    await first.send({ type: "open", id: 1, cols: 80, rows: 24 })
    await host.onMessage.emit({ type: "opened", id: 1 })
    await host.onMessage.emit({ type: "output", id: 1, data: "b2xk" })
    await first.disconnect()
    assert.equal(host.closed, false)
    await host.onMessage.emit({ type: "output", id: 1, data: "bmV3" })
    const next = b.connect()
    await next.send({ type: "hello" })
    assert.equal(b.hosts.length, 1)
    assert.deepEqual(next.messages.find(message => message.type === "host_ready")?.sessions, [1])
    assert.equal(b.timers.size, 0)
    await next.send({ type: "resume", id: 1 })
    assert.deepEqual(next.messages.filter(message => message.type === "output").map(message => message.data), ["b2xk", "bmV3"])
    const count = host.sent.length
    await first.send({ type: "input", id: 1, data: "bad" })
    assert.equal(host.sent.length, count)
    await next.send({ type: "input", id: 1, data: "good" })
    assert.equal(host.sent.at(-1).data, "good")
    const other = b.connect(2); await other.send({ type: "hello" })
    const different_origin = b.connect(1, "http://localhost:8081"); await different_origin.send({ type: "hello" })
    assert.equal(b.hosts.length, 3)
    await b.onRemoved.emit(1)
    assert.equal(host.closed, true); assert.equal(b.hosts[2].closed, true); assert.equal(b.hosts[1].closed, false)
})

test("detached leases expire, denied pages cannot resume and late approval never launches a host", async () => {
    const b = browser(), first = b.connect()
    await first.send({ type: "hello" }); await first.disconnect(); b.expire()
    assert.equal(b.hosts[0].closed, true)
    const next = b.connect(); await next.send({ type: "hello" }); assert.equal(b.hosts.length, 2)
    const denied = b.connect(1, "https://untrusted.example")
    await denied.send({ type: "hello" }); await denied.send({ type: "resume", id: 1 })
    assert.equal(b.hosts.length, 2); assert.equal(denied.messages[0].type, "host_error")
    const frame = b.connect(1, "http://localhost:8080", 1)
    await frame.send({ type: "hello" }); assert.equal(frame.messages[0].type, "host_error")
    const gone = b.connect(3), pending = gone.send({ type: "hello" })
    await gone.disconnect(); await pending
    assert.equal(b.hosts.length, 2)
})

test("replay memory is bounded and exited or explicitly closed sessions are never offered", async () => {
    const b = browser(), first = b.connect(); await first.send({ type: "hello" })
    const host = b.hosts[0]; await host.onMessage.emit({ type: "host_ready" })
    await first.send({ type: "open", id: 1, cols: 80, rows: 24 }); await host.onMessage.emit({ type: "opened", id: 1 })
    for (let index = 0; index < 80; index++) await host.onMessage.emit({ type: "output", id: 1, data: Buffer.alloc(7500, index).toString("base64") })
    await first.disconnect()
    const next = b.connect(); await next.send({ type: "hello" }); await next.send({ type: "resume", id: 1 })
    const replay = next.messages.filter(message => message.type === "output")
    assert.ok(replay.length > 0 && replay.length < 80)
    assert.ok(replay.reduce((sum, message) => sum + message.data.length, 0) <= 512 * 1024)
    assert.equal(Buffer.from(replay.at(-1)!.data, "base64")[0], 79)
    await host.onMessage.emit({ type: "error", id: 1, message: "bad input" })
    await next.send({ type: "hello" }); assert.deepEqual(next.messages.at(-1)?.sessions, [1])
    await host.onMessage.emit({ type: "exit", id: 1, code: 0 })
    await next.send({ type: "hello" }); assert.deepEqual(next.messages.at(-1)?.sessions, [])
    await next.send({ type: "open", id: 2, cols: 80, rows: 24 }); await next.send({ type: "close", id: 2 })
    await next.send({ type: "hello" }); assert.deepEqual(next.messages.at(-1)?.sessions, [])
})
