import { test } from "node:test"
import assert from "node:assert/strict"
import { Api_Live } from "../../cloud/gateway/relay.ts"
import { sign_origin } from "../../shared/sign.ts"

class Socket {
    readyState = 1
    bufferedAmount = 0
    attachment: any
    tags: string[] = []
    sent: any[] = []
    code?: number
    serializeAttachment(value: unknown) { this.attachment = structuredClone(value) }
    deserializeAttachment() { return structuredClone(this.attachment) }
    send(text: string) { this.sent.push(JSON.parse(text)) }
    close(code: number) { this.readyState = 3; this.code = code }
}
function fixture() {
    const sockets: Socket[] = [], storage = new Map<string, unknown>(), alarms: number[] = []
    const ctx = { acceptWebSocket(socket: any, tags: string[] = []) { socket.tags = tags; sockets.push(socket) }, getWebSockets(tag?: string) { return sockets.filter(socket => socket.readyState === 1 && (!tag || socket.tags.includes(tag))) as any }, storage: { async get<T>(key: string) { return storage.get(key) as T | undefined }, async put(key: string, value: unknown) { storage.set(key, structuredClone(value)) }, async setAlarm(at: number) { alarms.push(at) } } }
    let now = Date.now(), session = true
    const env: any = { ORIGIN_HMAC_SECRET: "k".repeat(40), GOOGLE_ADMIN_SUB: "owner", DB: { prepare() { return { bind() { return this }, async first() { return session ? { subject: "owner", email: "owner@example.com", name: "Owner", last_seen: now, passkey_count: 2, stepup_verified: now } : null } } } } }
    const deps = { pair: () => [new Socket(), new Socket()] as any, upgrade: () => new Response(null), now: () => now }
    const create = () => new Api_Live(ctx, env, deps)
    const producer = async (relay: Api_Live) => {
        const unsigned = new Request(`https://example.com/api/_/live/sample/v1/${"a".repeat(64)}`, { headers: { upgrade: "websocket" } })
        const headers = await sign_origin(unsigned, env.ORIGIN_HMAC_SECRET, "api-live-producer", now); headers.set("upgrade", "websocket")
        const request = new Request(unsigned, { headers }); assert.equal((await relay.fetch(request)).status, 200)
        return { socket: sockets.at(-1)!, request }
    }
    const subscribe = async (relay: Api_Live, cap: string, owner = false) => {
        const response = await relay.fetch(new Request("https://live/subscribe", { headers: { upgrade: "websocket", "x-jazu-live-role": "subscriber", "x-jazu-live": JSON.stringify({ cap, cursor: `${"e".repeat(24)}:0`, expires: now + 900000, transport: "websocket", ...(owner ? { session: "b".repeat(64), subject: "owner" } : {}) }) } }))
        assert.equal(response.status, 200)
        return sockets.at(-1)!
    }
    return { create, producer, subscribe, sockets, alarms, revoke: () => { session = false }, advance: () => { now += 900001 } }
}
const event = (cap: string, data: unknown = "hello") => JSON.stringify({ type: "events", caps: [cap], cursor: `${"e".repeat(24)}:1`, events: [{ id: `${"e".repeat(24)}:1`, event: "message", data }], closed: false })

test("hibernating relay restores private routing and rejects replayed producers and revoked owners", async () => {
    const f = fixture(), original = f.create(), producer = await f.producer(original)
    const public_client = await f.subscribe(original, "p".repeat(43)), owner = await f.subscribe(original, "o".repeat(43), true)
    const second = await f.subscribe(original, "q".repeat(43))
    const restored = f.create()
    const broadcast = JSON.parse(event("p".repeat(43))); broadcast.caps.push("q".repeat(43))
    await restored.webSocketMessage(producer.socket as any, JSON.stringify(broadcast))
    assert.equal(public_client.sent.length, 1); assert.equal(owner.sent.length, 0)
    assert.equal(second.sent.length, 1)
    assert.equal((await restored.fetch(producer.request)).status, 403)
    f.revoke()
    await restored.webSocketMessage(producer.socket as any, event("o".repeat(43), { private: true }))
    assert.equal(owner.sent.length, 0); assert.equal(owner.code, 1008)
    assert(!JSON.stringify(owner.attachment).includes("authorization"))
    f.advance(); await restored.alarm()
    assert.equal(public_client.code, 1008)
    assert.equal(second.code, 1008)
})

test("relay forwards JSON messages only to its producer and bounds malformed and slow consumers", async () => {
    const f = fixture(), relay = f.create(), producer = await f.producer(relay)
    const client = await f.subscribe(relay, "s".repeat(43))
    await relay.webSocketMessage(client as any, JSON.stringify({ command: "hello" }))
    assert.deepEqual(producer.socket.sent.at(-1), { type: "send", cap: "s".repeat(43), data: { command: "hello" } })
    client.bufferedAmount = 300000
    await relay.webSocketMessage(producer.socket as any, event("s".repeat(43)))
    assert.equal(client.code, 1013)
    await relay.webSocketMessage(producer.socket as any, JSON.stringify({ type: "events", cap: "s".repeat(43), events: [{ data: "bad" }] }))
    assert.equal(producer.socket.code, 1007)
})
