/* Real native child, HTTP policy transport, hibernating broker and browser-facing streams. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { once } from "node:events"
import { build } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { Api_Manager } from "../../../../src/server/api/manager.ts"
import { personal_server } from "../../../../src/server/repo/index.ts"
import type { Api_Call } from "../../../../shared/api/types.ts"
import { custom_api_route } from "../../../../cloud/gateway.ts"

test("native API events reach SSE and WebSockets through the durable relay without origin polling", { timeout: 40000 }, async () => {
    const environment: NodeJS.ProcessEnv = {}
    const root = mkdtempSync(join(tmpdir(), "jazu-live-")), manager = new Api_Manager(join(root, "state"), resolve("src/server/api/child.ts"), environment)
    const secret = "s".repeat(40), server = personal_server({ secret, repositories: {}, port: 0, apis: manager })
    await once(server, "listening")
    const origin = `http://127.0.0.1:${(server.address() as any).port}`, bundle = await build({ entryPoints: ["cloud/router/index.ts"], bundle: true, write: false, platform: "browser", format: "esm" })
    let origin_calls = 0
    const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-11-04", compatibilityFlags: ["enable_request_signal"], bindings: { DOMAIN: "example.com", PAGES_ORIGIN: "https://pages.example.com", PERSONAL_ORIGIN: origin, ORIGIN_HMAC_SECRET: secret }, durableObjects: { API_LIVE: { className: "Api_Live", useSQLite: true } }, outboundService: async edge => {
        origin_calls++
        return fetch(new Request(new URL(new URL(edge.url).pathname, origin), { method: edge.method, headers: Object.fromEntries(edge.headers.entries()), body: await edge.text() }))
    } }))
    const request = (path: string, extra: Partial<Api_Call> = {}): Api_Call => ({ method: "GET", path, query: {}, headers: {}, actor: { owner: false }, ip: "local", request_id: crypto.randomUUID(), ...extra })
    const count = async () => (await manager.call("stream", 1, request("/count"))).body as any
    const drained = async () => { for (let i = 0; i < 100; i++) { if ((await count()).data === 0) return; await new Promise(resolve => setTimeout(resolve, 10)) }; assert.equal((await count()).data, 0) }
    try {
        environment.JAZU_ORIGIN = (await runtime.ready).origin; environment.ORIGIN_HMAC_SECRET = secret
        const file = join(root, "stream.auto.js")
        writeFileSync(file, `const api=new API({id:'stream',version:1,access:'public',deprecated:'2027-01-01'});const c=api.channel('updates');api.stream('/events',()=>c);api.post('/emit',ctx=>c.emit(ctx.body));api.get('/count',()=>api.streams.connections.size);api.socket('/socket',(_,socket)=>{socket.send({ready:true});socket.onmessage=value=>socket.send({echo:value})});`)
        await manager.deploy(file)
        const edge = (path: string, options?: Parameters<Miniflare["dispatchFetch"]>[1]) => runtime.dispatchFetch(`https://api.example.com/api/stream/v1${path}`, options)
        const namespace = await runtime.getDurableObjectNamespace("API_LIVE")
        const sse = (path: string, options?: RequestInit) => custom_api_route(new Request(`https://api.example.com/api/stream/v1${path}`, options), { DOMAIN: "example.com", PAGES_ORIGIN: "https://pages.example.com", PERSONAL_ORIGIN: origin, ORIGIN_HMAC_SECRET: secret, API_LIVE: namespace as any })
        const ticket_response = await edge("/events", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }), ticket_body = await ticket_response.json() as any
        assert.equal(ticket_response.status, 200, JSON.stringify(ticket_body))
        const ticket = ticket_body.data.ticket
        const response = await sse(`/events?ticket=${ticket}`)
        if (response.status !== 200) assert.fail(await response.text())
        assert.equal(response.headers.get("content-type"), "text/event-stream; charset=utf-8")
        assert.equal(response.headers.get("sunset"), new Date("2027-01-01").toUTCString())
        const reader = response.body!.getReader(), decoder = new TextDecoder()
        const next_event = async (reader: ReadableStreamDefaultReader<Uint8Array>) => { for (let i = 0; i < 10; i++) { const text = decoder.decode((await reader.read()).value); if (text.includes("data:")) return text }; throw Error("No stream event") }
        const before = origin_calls
        await new Promise(resolve => setTimeout(resolve, 1200)); assert.equal(origin_calls, before)
        await manager.call("stream", 1, request("/emit", { method: "POST", body: { live: true } }))
        const first = await next_event(reader)
        assert.match(first, /data: {"live":true}/)
        const cursor = /^id: (.+)$/m.exec(first)![1]
        await reader.cancel(); await drained()
        await manager.call("stream", 1, request("/emit", { method: "POST", body: { resumed: true } }))
        const resumed = await sse("/events", { headers: { "last-event-id": cursor } }), resumed_reader = resumed.body!.getReader()
        assert.match(await next_event(resumed_reader), /"resumed":true/)
        await resumed_reader.cancel(); await drained()
        const socket_ticket = (await (await edge("/socket", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).json() as any).data.ticket
        const upgraded = await edge(`/socket?ticket=${socket_ticket}`, { headers: { upgrade: "websocket", origin: "https://example.com" } })
        assert.equal(upgraded.status, 101)
        const socket = upgraded.webSocket!, messages: any[] = []
        const done = new Promise<void>(resolve => socket.addEventListener("message", event => { const value = JSON.parse(String(event.data)); messages.push(value); if (value.data?.ready) socket.send(JSON.stringify("hello")); if (value.data?.echo === "hello") resolve() }))
        socket.accept(); await done
        assert(messages.some(value => value.data.echo === "hello")); socket.close(1000); await drained()
        assert.equal((await edge("/socket", { headers: { upgrade: "websocket", origin: "https://evil.example" } })).status, 403)
    } finally {
        await manager.close(); await runtime.dispose(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }); rmSync(root, { recursive: true, force: true })
    }
})
