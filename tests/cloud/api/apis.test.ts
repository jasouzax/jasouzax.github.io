import { test } from "node:test"
import assert from "node:assert/strict"
import { apis_route } from "../../../cloud/api/apis.ts"
import { auth_hash } from "../../../cloud/api/auth.ts"
import { verify_origin } from "../../../shared/sign.ts"
import type { worker_env } from "../../../cloud/router/index.ts"

function fixture(owner = true, locked = false): worker_env {
    return { GOOGLE_ADMIN_SUB: owner ? "owner" : "another-subject", DOMAIN: "example.com", PAGES_ORIGIN: "https://pages.example.com", PERSONAL_ORIGIN: "https://personal-server.example.com", ORIGIN_HMAC_SECRET: "k".repeat(40), DB: { prepare() { return { bind() { return this }, async first<T>() { return { subject: "owner", email: "owner@example.com", name: "Owner", last_seen: Date.now(), passkey_count: 2, stepup_verified: locked ? null : Date.now() } as T }, async all<T>() { return { results: [] as T[] } }, async run() {} } } } }
}
test("API administration requires a current owner, CSRF on writes and bounded explicit commands", async () => {
    const env = fixture(), token = "r".repeat(43), cookie = `__Host-jazu_session=${token}`, csrf = await auth_hash(`csrf\n${token}`)
    const calls: Request[] = [], seen = new Map<string, number>()
    const upstream: typeof fetch = async input => {
        const request = input as Request; calls.push(request)
        assert.equal(request.headers.get("cookie"), null); assert.equal(request.headers.get("authorization"), null)
        assert.equal(request.headers.get("x-jazu-client"), "api-admin")
        assert(await verify_origin(request, env.ORIGIN_HMAC_SECRET!, seen))
        return Response.json(request.url.endsWith("status") ? [{ id: "counter", version: 1, online: true }] : { stopped: true })
    }
    const get = () => new Request("https://example.com/api/_/apis", { headers: { cookie } })
    const post = (body: unknown, action = "stop") => new Request(`https://example.com/api/_/apis/${action}`, { method: "POST", headers: { cookie, origin: "https://example.com", "x-jazu-work": "1", "x-jazu-csrf": csrf, "content-type": "application/json" }, body: JSON.stringify(body) })
    assert.equal((await apis_route(new Request(get().url), env, upstream)).status, 404)
    assert.equal((await apis_route(get(), fixture(false), upstream)).status, 404)
    assert.equal((await apis_route(get(), fixture(true, true), upstream)).status, 404)
    assert.equal(calls.length, 0)
    const status = await apis_route(get(), env, upstream)
    assert.equal(status.headers.get("cache-control"), "no-store"); assert.equal((await status.json() as any).data[0].id, "counter")
    assert.equal((await apis_route(post({ id: "counter", version: 1 }), env, upstream)).status, 200)
    const forged = post({ id: "counter", version: 1 }); forged.headers.delete("x-jazu-csrf")
    assert.equal((await apis_route(forged, env, upstream)).status, 403)
    assert.equal((await apis_route(post({ id: "_", version: 1 }), env, upstream)).status, 400)
    assert.equal((await apis_route(post({ id: "counter", version: 1, source: "/tmp/other.auto.js" }), env, upstream)).status, 400)
    assert.equal((await apis_route(post({ source: "relative.auto.js" }, "deploy"), env, upstream)).status, 400)
    assert.equal((await apis_route(post({ source: "/tmp/counter.auto.js" }, "deploy"), env, upstream)).status, 200)
    assert.equal((await apis_route(post({ source: "x".repeat(5000) }, "deploy"), env, upstream)).status, 413)
    assert.equal(calls.length, 3)
})

test("API administration signs only the selected configured node and rejects unknown destinations", async () => {
    const env = { ...fixture(), NODE_ORIGINS: JSON.stringify({ office: "https://office-server.example.com" }) }
    const calls: Request[] = [], cookie = `__Host-jazu_session=${"r".repeat(43)}`
    const upstream: typeof fetch = async input => { const request = input as Request; calls.push(request); assert(await verify_origin(request, env.ORIGIN_HMAC_SECRET!, new Map())); return Response.json([]) }
    const get = (node: string) => new Request(`https://example.com/api/_/apis?node=${encodeURIComponent(node)}`, { headers: { cookie } })
    assert.equal((await apis_route(get("office"), env, upstream)).status, 200)
    assert.equal(new URL(calls[0].url).origin, "https://office-server.example.com")
    assert.equal((await apis_route(get("unknown"), env, upstream)).status, 503)
    assert.equal((await apis_route(get("../office"), env, upstream)).status, 400)
    assert.equal(calls.length, 1)
})
