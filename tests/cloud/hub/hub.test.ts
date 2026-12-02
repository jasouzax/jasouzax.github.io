/* Server_Hub with fake sockets: relaying and peer injection, endpoint privacy, gateway answers/timeouts/limits, one-minute snapshot, picture routing. */
import { Api_Registry, serve_http } from "../../../src/server/api/prototype.ts"
import { Script_Runner } from "../../../src/server/browser/runner.ts"
import { route } from "../../../cloud/router/index.ts"
import { test, mock } from "node:test"
import assert from "node:assert/strict"
import { Server_Hub, snapshot_max_age, agent_lease_ms } from "../../../cloud/hub/hub.ts"

class Fake {
    readyState = 1
    sent: (string | Uint8Array)[] = []
    attachment: unknown = null
    closed: number | null = null
    send(data: string | Uint8Array) { this.sent.push(data) }
    close(code?: number) { this.readyState = 3; this.closed = code ?? 1000 }
    serializeAttachment(value: unknown) { assert(Buffer.byteLength(JSON.stringify(value)) < 2048, "Cloudflare attachment limit"); this.attachment = value }
    deserializeAttachment() { return this.attachment as any }
    json(): any[] { return this.sent.filter(item => typeof item === "string").map(item => JSON.parse(item as string)) }
}
function setup() {
    const tags = new Map<Fake, string[]>()
    const store = new Map<string, unknown>()
    const pairs: Fake[] = []
    let clock = 1_000_000
    const ctx = {
        acceptWebSocket: (ws: any, list?: string[]) => { tags.set(ws, list ?? []) },
        getWebSockets: (tag?: string) => [...tags].filter(([, list]) => !tag || list.includes(tag)).map(([ws]) => ws) as any[],
        setWebSocketAutoResponse() {},
        storage: { get: async (key: string) => store.get(key) as any, put: async (key: string, value: unknown) => { store.set(key, value) }, delete: async (key: string) => store.delete(key) },
    }
    const hub = new Server_Hub(ctx as any, {}, { make_pair: () => { const server = new Fake(); pairs.push(server); return [new Fake() as any, server as any] }, upgrade: () => new Response(null, { status: 200 }), now: () => clock })
    const connect = async (role: "agent" | "owner", extra: Record<string, string> = {}) => {
        const response = await hub.fetch(new Request(`https://hub.internal/connect-${role}`, { headers: { "x-jazu-role": role, ...extra } }))
        return { response, socket: pairs.at(-1)! }
    }
    return { hub, connect, store, tags, ctx, advance: (ms: number) => { clock += ms } }
}
const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)) }
const call = (overrides: object = {}) => ({ name: "sample", method: "GET", path: "x", query: {}, headers: {}, body: "", ip: "1.1.1.1", owner: false, ...overrides })
async function answered(hub: Server_Hub, agent: { socket: Fake }, pending: Promise<Response>, status = 200): Promise<Response> {
    await flush()
    const request = agent.socket.json().findLast((item: any) => item.t === "api_req")
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_res", id: request.id, status, headers: {}, body: "" }))
    return pending
}
const gateway = (hub: Server_Hub, body: object) => hub.fetch(new Request("https://hub.internal/call", { method: "POST", headers: { "x-jazu-role": "gateway" }, body: JSON.stringify(body) }))

test("only the Worker's role headers open a connection, and a page cannot reach the gateway", async () => {
    const { hub } = setup()
    assert.equal((await hub.fetch(new Request("https://hub.internal/connect-agent"))).status, 404)
    assert.equal((await hub.fetch(new Request("https://hub.internal/connect-owner", { headers: { "x-jazu-role": "agent" } }))).status, 404)
    assert.equal((await hub.fetch(new Request("https://hub.internal/call", { method: "POST", body: "{}" }))).status, 404)
})

test("owner socket attachments survive hibernation and revocation targets a session or whole account", async () => {
    const { hub, connect } = setup()
    const first = await connect("owner"), second = await connect("owner"), third = await connect("owner")
    first.socket.serializeAttachment({ ...first.socket.deserializeAttachment(), subject: "owner-a", session: "a".repeat(64) })
    second.socket.serializeAttachment({ ...second.socket.deserializeAttachment(), subject: "owner-a", session: "b".repeat(64) })
    third.socket.serializeAttachment({ ...third.socket.deserializeAttachment(), subject: "owner-b", session: "c".repeat(64) })
    const revoke = (body: object, role = "worker") => hub.fetch(new Request("https://hub.internal/revoke-owner", { method: "POST", headers: { "x-jazu-role": role }, body: JSON.stringify(body) }))
    assert.equal((await revoke({ subject: "owner-a" }, "owner")).status, 404)
    assert.equal((await revoke({})).status, 400)
    assert.equal((await revoke({ session: "a".repeat(64) })).status, 200)
    assert.equal(first.socket.closed, 1008); assert.equal(second.socket.closed, null)
    assert.equal((await revoke({ subject: "owner-a" })).status, 200)
    assert.equal(second.socket.closed, 1008); assert.equal(third.socket.closed, null)
})

test("pages and agent: welcome, viewer counts, peer injection that cannot be spoofed, targeted and broadcast answers", async () => {
    const { hub, connect } = setup()
    const owner = await connect("owner")
    assert.deepEqual(owner.socket.json()[0].online, false)
    const agent = await connect("agent")
    assert.deepEqual(agent.socket.json()[0], { t: "viewers", count: 1 })
    assert.deepEqual(owner.socket.json().at(-1), { t: "status", online: true })
    const second = await connect("owner")
    assert.deepEqual(agent.socket.json().at(-1), { t: "viewers", count: 2 })
    const peer = owner.socket.json()[0].peer, other = second.socket.json()[0].peer
    await hub.webSocketMessage(owner.socket as any, JSON.stringify({ t: "fs", id: 3, op: "stat", path: "/", peer: "forged" }))
    assert.deepEqual(agent.socket.json().at(-1), { t: "fs", id: 3, op: "stat", path: "/", peer })
    await hub.webSocketMessage(owner.socket as any, JSON.stringify({ t: "api_set", apis: [] }))
    await hub.webSocketMessage(owner.socket as any, "not json")
    assert.equal(agent.socket.json().length, 3, "viewers x2 and the fs request only")
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "fs_ok", id: 3, result: { op: "mkdir" }, to: other }))
    assert.equal(second.socket.json().at(-1).t, "fs_ok")
    assert.notEqual(owner.socket.json().at(-1).t, "fs_ok")
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "auto_status", path: "/a.auto.js", running: true }))
    assert.equal(owner.socket.json().at(-1).t, "auto_status")
    assert.equal(second.socket.json().at(-1).t, "auto_status")
    await hub.webSocketClose(second.socket as any)
    assert.deepEqual(agent.socket.json().slice(-2), [{ t: "peer_gone", peer: other }, { t: "viewers", count: 1 }])
})

test("offline: requests that wait for an answer get an error at once, others are dropped; at most four pages", async () => {
    const { hub, connect } = setup()
    const owner = await connect("owner")
    await hub.webSocketMessage(owner.socket as any, JSON.stringify({ t: "fs", id: 9, op: "stat", path: "/" }))
    await hub.webSocketMessage(owner.socket as any, JSON.stringify({ t: "pty_open", id: 2, cols: 80, rows: 24 }))
    const replies = owner.socket.json().filter(item => !["welcome", "servers"].includes(item.t))
    assert.equal(replies[0].t, "fs_err"); assert.equal(replies[0].id, 9)
    assert.equal(replies[1].t, "pty_err")
    for (let i = 0; i < 3; i++) await connect("owner")
    assert.equal((await connect("owner")).response.status, 429)
})

test("pictures go only to pages that watch a window", async () => {
    const { hub, connect } = setup()
    const watching = await connect("owner"), idle = await connect("owner"), agent = await connect("agent")
    await hub.webSocketMessage(watching.socket as any, JSON.stringify({ t: "feed_watch", id: 4, max_width: 800 }))
    await hub.webSocketMessage(agent.socket as any, Uint8Array.of(1, 0, 0, 0, 4, 7).buffer)
    await hub.webSocketMessage(watching.socket as any, Uint8Array.of(1, 0, 0, 0, 4, 7).buffer)
    assert.equal(watching.socket.sent.filter(item => typeof item !== "string").length, 1)
    assert.equal(idle.socket.sent.filter(item => typeof item !== "string").length, 0)
    await hub.webSocketMessage(watching.socket as any, JSON.stringify({ t: "feed_watch", id: null, max_width: 800 }))
    await hub.webSocketMessage(agent.socket as any, Uint8Array.of(1, 0, 0, 0, 4, 8).buffer)
    assert.equal(watching.socket.sent.filter(item => typeof item !== "string").length, 1)
})

test("gateway: unknown and private-for-strangers look identical; public and owner calls reach the agent and come back", async () => {
    const { hub, connect } = setup()
    const agent = await connect("agent")
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_set", apis: [{ name: "open", public: true }, { name: "secret", public: false }, { name: "v1", public: true }, { name: "bad name", public: true }] }))
    const missing = await gateway(hub, call({ name: "nothing" })), hidden = await gateway(hub, call({ name: "secret" }))
    assert.equal(missing.status, 404); assert.equal(hidden.status, 404)
    assert.deepEqual(await missing.json(), await hidden.json())
    assert.equal((await gateway(hub, call({ name: "v1" }))).status, 404)
    for (const [name, owner] of [["open", false], ["secret", true]] as const) {
        const pending = gateway(hub, call({ name, owner, path: "a/b", query: { q: "1" } }))
        await flush()
        const request = agent.socket.json().findLast((item: any) => item.t === "api_req")
        assert.equal(request.name, name); assert.equal(request.path, "a/b")
        await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_res", id: request.id, status: 201, headers: { "content-type": "text/plain" }, body: "aGk=" }))
        assert.deepEqual(await (await pending).json(), { status: 201, headers: { "content-type": "text/plain" }, body: "aGk=" })
    }
})

test("gateway: 503 offline, 504 on silence, 429 for a noisy stranger but never for the owner, apis forgotten when the agent leaves", async () => {
    mock.timers.enable({ apis: ["setTimeout"] })
    try {
        const { hub, connect, store } = setup()
        const agent = await connect("agent")
        await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_set", apis: [{ name: "open", public: true }] }))
        const silent = gateway(hub, call({ owner: true, name: "open" }))
        await flush()
        mock.timers.tick(36_000)
        assert.equal((await silent).status, 504)
        for (let i = 0; i < 30; i++) {
            const pending = gateway(hub, call({ name: "open", ip: "9.9.9.9" }))
            await flush()
            const request = agent.socket.json().findLast((item: any) => item.t === "api_req")
            await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_res", id: request.id, status: 200, headers: {}, body: "" }))
            await pending
        }
        const limited = await gateway(hub, call({ name: "open", ip: "9.9.9.9" }))
        assert.equal(limited.status, 429); assert.ok(limited.headers.get("retry-after"))
        const owner_call = await answered(hub, agent, gateway(hub, call({ name: "open", ip: "9.9.9.9", owner: true })), 202)
        assert.equal((await owner_call.json()).status, 202, "the owner is not rate limited")
        agent.socket.close()
        await hub.webSocketClose(agent.socket as any)
        assert.equal((await gateway(hub, call({ name: "open", owner: true }))).status, 404)
        assert.equal(store.has("apis"), false)
    } finally { mock.timers.reset() }
})

test("snapshot: fetched once per minute for any number of visitors, kept for the offline page", async () => {
    const { hub, connect, advance } = setup()
    const status = () => hub.fetch(new Request("https://hub.internal/status")).then(response => response.json()) as Promise<any>
    assert.deepEqual(await status(), { online: false, snapshot: null, stale: true })
    const agent = await connect("agent")
    const first = Promise.all([status(), status(), status()])
    await flush()
    const requests = agent.socket.json().filter((item: any) => item.t === "fastfetch_req")
    assert.equal(requests.length, 1, "single flight")
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "fastfetch_res", id: requests[0].id, text: "OS: Pi", taken_at: 1 }))
    for (const result of await first) assert.deepEqual([result.online, result.snapshot.text, result.stale], [true, "OS: Pi", false])
    await status()
    assert.equal(agent.socket.json().filter((item: any) => item.t === "fastfetch_req").length, 1, "cached")
    advance(snapshot_max_age + 1)
    const again = status()
    await flush()
    assert.equal(agent.socket.json().filter((item: any) => item.t === "fastfetch_req").length, 2)
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "fastfetch_res", id: 2, text: "OS: Pi 2", taken_at: 1 }))
    assert.equal((await again).snapshot.text, "OS: Pi 2")
    agent.socket.close(); await hub.webSocketClose(agent.socket as any)
    advance(10 * snapshot_max_age)
    const offline = await status()
    assert.deepEqual([offline.online, offline.snapshot.text, offline.stale], [false, "OS: Pi 2", true])
})


test("public automation script answers through the website router and agent hub", async () => {
    const { hub, connect } = setup(), apis = new Api_Registry()
    const agent = await connect("agent")
    const publish = () => hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_set", apis: apis.list() }))
    const send = agent.socket.send.bind(agent.socket)
    agent.socket.send = data => {
        send(data)
        if (typeof data !== "string") return
        const message = JSON.parse(data)
        if (message.t === "api_req") void serve_http(apis, message).then(answer => hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_res", ...answer })))
    }
    const runner = new Script_Runner({
        read_source: async () => "const api = new API('test', {public: true}); api.get('', () => ({msg:'Hello World'})); await new Promise(()=>{});",
        web_class: class { static pages = []; static keep_alive = false } as any,
        apis, root: process.cwd(), catch_stray: false,
    })
    const env = { DOMAIN: "example.com", PAGES_ORIGIN: "https://pages.example.net", SERVER_HUB: { idFromName: () => "main", get: () => ({ fetch: (request: Request) => hub.fetch(request) }) } }
    const request = (path: string, method = "GET") => route(new Request(`https://example.com${path}`, { method }), env)
    try {
        await runner.start("/test.auto.js")
        await flush(); await publish()
        for (const path of ["/api/test", "/api/test/"]) {
            const response = await request(path)
            assert.equal(response.status, 200)
            assert.deepEqual(await response.json(), { msg: "Hello World" })
            assert.equal(response.headers.get("content-security-policy"), "sandbox")
        }
        assert.equal(await (await request("/api/test", "HEAD")).text(), "")
        assert.equal((await request("/api/test/unknown")).status, 404)
        assert.equal((await request("/api/unknown")).status, 404)
        const private_api = apis.create({ script_id: "private", script_name: () => "private", run: task => task(), report() {}, closed() {} }, "private")
        private_api.get("", () => "secret")
        await publish()
        assert.equal((await request("/api/private")).status, 404)
        await runner.stop("/test.auto.js"); await publish()
        assert.equal((await request("/api/test")).status, 404)
    } finally { await runner.stop("/test.auto.js") }
})


test("multiple nodes retain ownership through hibernation and isolate filesystem, pictures and gateway answers", async () => {
    const { hub, connect, ctx } = setup()
    const a = await connect("agent", { "x-jazu-node": "alpha", "x-jazu-roles": "repo,browser,api" })
    const b = await connect("agent", { "x-jazu-node": "beta", "x-jazu-roles": "api,browser" })
    assert.equal(a.socket.closed, null)
    const pageA = await connect("owner", { "x-jazu-node": "alpha" }), pageB = await connect("owner", { "x-jazu-node": "beta" })
    const resumed = new Server_Hub(ctx as any, {})
    await resumed.webSocketMessage(pageB.socket as any, JSON.stringify({ t: "fs", id: 72, op: "stat", path: "/", peer: "forged" }))
    assert.equal(b.socket.json().at(-1).id, 72)
    assert.equal(a.socket.json().some(item => item.id === 72), false)
    await resumed.webSocketMessage(pageB.socket as any, JSON.stringify({ t: "feed_watch", id: 4, max_width: 800 }))
    const packet = Uint8Array.of(1, 0, 0, 0, 4, 8).buffer
    await resumed.webSocketMessage(a.socket as any, packet)
    assert.equal(pageB.socket.sent.some(item => typeof item !== "string"), false)
    await resumed.webSocketMessage(b.socket as any, packet)
    assert.equal(pageB.socket.sent.filter(item => typeof item !== "string").length, 1)
    await resumed.webSocketMessage(a.socket as any, JSON.stringify({ t: "fs_ok", id: 72, to: pageB.socket.json()[0].peer, result: { op: "mkdir" } }))
    assert.equal(pageB.socket.json().some(item => item.t === "fs_ok"), false)
    await resumed.webSocketMessage(b.socket as any, JSON.stringify({ t: "api_set", apis: [{ name: "beta-api", public: true }] }))
    const pending = gateway(resumed, call({ name: "beta-api" }))
    await flush()
    const request = b.socket.json().findLast(item => item.t === "api_req")
    let settled = false; void pending.then(() => { settled = true })
    await resumed.webSocketMessage(a.socket as any, JSON.stringify({ t: "api_res", id: request.id, status: 201, headers: {}, body: "" }))
    await flush(); assert.equal(settled, false)
    await resumed.webSocketMessage(b.socket as any, JSON.stringify({ t: "api_res", id: request.id, status: 202, headers: {}, body: "" }))
    assert.equal((await (await pending).json()).status, 202)
    b.socket.close(); await resumed.webSocketClose(b.socket as any)
    assert.equal(pageB.socket.json().findLast(item => item.t === "status").online, false)
    assert.equal(pageA.socket.json().findLast(item => item.t === "welcome").online, true)
    const before = a.socket.json().length
    await resumed.webSocketMessage(pageB.socket as any, JSON.stringify({ t: "fs", id: 73, op: "stat", path: "/" }))
    assert.equal(a.socket.json().length, before, "an offline selected node must never fall through to another machine")
})

test("duplicate identities and exclusive roles are refused without replacing their holder", async () => {
    const { hub, connect } = setup()
    const a = await connect("agent", { "x-jazu-node": "home", "x-jazu-roles": "people" })
    assert.equal((await connect("agent", { "x-jazu-node": "home", "x-jazu-roles": "api" })).response.status, 409)
    const conflict = await connect("agent", { "x-jazu-node": "office", "x-jazu-roles": "people" })
    assert.equal(conflict.response.status, 409)
    assert.match(await conflict.response.text(), /home/)
    assert.equal(a.socket.closed, null)
    a.socket.close(); await hub.webSocketClose(a.socket as any)
    assert.equal((await connect("agent", { "x-jazu-node": "office", "x-jazu-roles": "people" })).response.status, 200)
})

test("expired hibernating node heartbeats release identities and registration state", async () => {
    const { hub, connect, ctx, advance, store } = setup()
    Object.assign(ctx, { getWebSocketAutoResponseTimestamp: () => new Date(1_000_000) })
    const original = await connect("agent", { "x-jazu-node": "home", "x-jazu-roles": "people" })
    const registration = original.socket.deserializeAttachment().registration
    store.set(`node-mounts:${registration}`, { private: "stale fixture" })
    advance(agent_lease_ms + 1)
    const replacement = await connect("agent", { "x-jazu-node": "home", "x-jazu-roles": "people" })
    assert.equal(replacement.response.status, 200); assert.equal(original.socket.closed, 1001)
    assert.equal(store.has(`node-mounts:${registration}`), false)
    assert.notEqual(replacement.socket.deserializeAttachment().registration, registration)
})

test("headless base nodes register without claiming unassigned services", async () => {
    const { connect } = setup()
    const node = await connect("agent", { "x-jazu-node": "personal", "x-jazu-roles": "" })
    assert.equal(node.response.status, 200)
    assert.deepEqual(node.socket.deserializeAttachment().roles, [])
})

test("recent automatic heartbeats preserve a live node across hibernation and reject duplicates", async () => {
    const { hub, connect, ctx, advance } = setup()
    let heartbeat = 1_000_000
    Object.assign(ctx, { getWebSocketAutoResponseTimestamp: () => new Date(heartbeat) })
    const original = await connect("agent", { "x-jazu-node": "home" })
    advance(agent_lease_ms + 1); heartbeat += agent_lease_ms
    const resumed = new Server_Hub(ctx as any, {}, { now: () => heartbeat + 1 })
    const duplicate = await resumed.fetch(new Request("https://hub.internal/connect-agent", { headers: { "x-jazu-role": "agent", "x-jazu-node": "home" } }))
    assert.equal(duplicate.status, 409); assert.equal(original.socket.closed, null)
})


test("an API id has one live publisher and conflicts identify its holder", async () => {
    const { hub, connect } = setup()
    const a = await connect("agent", { "x-jazu-node": "alpha", "x-jazu-roles": "api" })
    const b = await connect("agent", { "x-jazu-node": "beta", "x-jazu-roles": "api" })
    const publish = (socket: Fake) => hub.webSocketMessage(socket as any, JSON.stringify({ t: "api_set", apis: [{ name: "counter", public: true }] }))
    await publish(a.socket); await publish(b.socket)
    assert.match(b.socket.json().findLast(item => item.t === "registration_error").message, /counter.*alpha/)
    assert.equal(b.socket.deserializeAttachment().apis, undefined)
    a.socket.close(); await hub.webSocketClose(a.socket as any); await publish(b.socket)
    assert.equal((await answered(hub, b, gateway(hub, call({ name: "counter" })))).status, 200)
})


test("large endpoint lists survive hibernation without exceeding socket attachment limits", async () => {
    const { hub, connect, ctx, store } = setup(), agent = await connect("agent")
    const apis = Array.from({ length: 200 }, (_, i) => ({ name: `endpoint-${i}-${"x".repeat(40)}`, public: true }))
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "api_set", apis }))
    assert(Buffer.byteLength(JSON.stringify(agent.socket.deserializeAttachment())) < 512)
    const resumed = new Server_Hub(ctx as any, {})
    const response = await answered(resumed, agent, gateway(resumed, call({ name: apis[199].name })))
    assert.equal(response.status, 200)
    agent.socket.close(); await resumed.webSocketClose(agent.socket as any)
    assert.equal([...store.keys()].some(key => key.startsWith("node-apis:")), false)
})


test("logical mounts are private, role-bound and stored outside socket attachments", async () => {
    const { hub, connect, ctx, store } = setup(), agent = await connect("agent", { "x-jazu-node": "home", "x-jazu-roles": "repo" })
    const mounts = { "/srv/projects/jazu": "/home/owner/projects/jazu", "/home/alice_0123456789": "/state/clients/alice/home" }
    await hub.webSocketMessage(agent.socket as any, JSON.stringify({ t: "node_mounts", mounts }))
    const request = (role: string) => new Request("https://hub.internal/nodes/home", { headers: { "x-jazu-role": role } })
    assert.equal((await hub.fetch(request("worker"))).status, 404)
    const resumed = new Server_Hub(ctx as any, {})
    assert.deepEqual(await (await resumed.fetch(request("owner"))).json(), { id: "home", mounts })
    assert.equal(JSON.stringify(agent.socket.deserializeAttachment()).includes("/home/owner"), false)
    await resumed.webSocketMessage(agent.socket as any, JSON.stringify({ t: "node_mounts", mounts: { "/etc": "/etc" } }))
    assert.deepEqual((await (await resumed.fetch(request("owner"))).json()).mounts, mounts)
    const oversized = Object.fromEntries(Array.from({ length: 60 }, (_, index) => [`/srv/projects/repo-${index}`, `/工作/${"項".repeat(600)}`]))
    assert(JSON.stringify(oversized).length < 96000)
    await resumed.webSocketMessage(agent.socket as any, JSON.stringify({ t: "node_mounts", mounts: oversized }))
    assert.deepEqual((await (await resumed.fetch(request("owner"))).json()).mounts, mounts, "multibyte paths obey the encoded storage limit")
    agent.socket.close(); await resumed.webSocketClose(agent.socket as any)
    assert.equal([...store.keys()].some(key => key.startsWith("node-mounts:")), false)
})

test("a page's node connections share its tab limit while a fifth independent page is refused", async () => {
    const { connect } = setup()
    for (let tab = 1; tab <= 4; tab++) {
        for (const node of ["home", "office"]) assert.equal((await connect("owner", { "x-jazu-tab": String(tab).repeat(32), "x-jazu-node": node })).response.status, 200)
    }
    assert.equal((await connect("owner", { "x-jazu-tab": "5".repeat(32) })).response.status, 429)
})
