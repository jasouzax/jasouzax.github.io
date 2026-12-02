import { test } from "node:test"
import assert from "node:assert/strict"
import { Api_Registry } from "../../cloud/hub/api_registry.ts"
import { sign_origin } from "../../shared/sign.ts"
import { custom_api_route } from "../../cloud/gateway.ts"

test("API catalogs serialize claims, retain offline holders and survive hibernation without stale overwrites", async () => {
    const stored = new Map<string, unknown>(), store = { async get<T>(key: string) { return structuredClone(stored.get(key)) as T | undefined }, async put(key: string, value: unknown) { stored.set(key, structuredClone(value)) } }
    const env = { ORIGIN_HMAC_SECRET: "k".repeat(40), NODE_ORIGINS: JSON.stringify({ home: "https://home.example.com", staging: "https://staging.example.com" }) }
    let registry = new Api_Registry(store, env)
    const claim = async (node: string, revision: number, ids: string[]) => {
        const request = new Request("https://example.com/api/_/api-registry", { method: "POST", body: JSON.stringify({ node, revision, ids }) })
        const headers = await sign_origin(request, env.ORIGIN_HMAC_SECRET, "api-register")
        return registry.register(new Request(request, { headers }))
    }
    const claims = await Promise.all([claim("home", 1, ["counter"]), claim("staging", 1, ["counter"])])
    assert.deepEqual(claims.map(response => response.status).sort(), [200, 409])
    const holder = (await (await registry.owner("counter")).json() as any).node, other = holder === "home" ? "staging" : "home"
    registry = new Api_Registry(store, env)
    assert.equal((await (await registry.owner("counter")).json() as any).node, holder)
    const rejected = await claim(other, 2, ["counter"])
    assert.equal(rejected.status, 409); assert((await rejected.text()).includes(holder))
    assert.equal((await claim(holder, 1, ["counter"])).status, 200, "an acknowledged catalog retry is idempotent")
    assert.equal((await claim(holder, 2, [])).status, 200)
    assert.equal((await claim(holder, 1, ["counter"])).status, 409)
    assert.equal((await claim(other, 3, ["counter"])).status, 200)
    assert.equal((await claim("unknown", 1, ["other"])).status, 400)
    assert.equal((await registry.register(new Request("https://example.com/api/_/api-registry", { method: "POST", body: "{}" }))).status, 403)
})

test("the gateway targets the registered holder and never falls through when it is offline", async () => {
    let holder = "home", contacted: string[] = []
    const env = { DOMAIN: "example.com", PERSONAL_ORIGIN: "https://default.example.com", PAGES_ORIGIN: "https://pages.example.com", ORIGIN_HMAC_SECRET: "k".repeat(40), NODE_ORIGINS: JSON.stringify({ home: "https://home.example.com", staging: "https://staging.example.com" }), SERVER_HUB: { idFromName: (name: string) => name, get: () => ({ async fetch() { return Response.json({ node: holder }) } }) } }
    const request = new Request("https://api.example.com/api/offline/v1/")
    const response = await custom_api_route(request, env, async request => { contacted.push(new URL(request.url).origin); throw Error("Offline") })
    assert.equal(response.status, 503); assert.deepEqual(contacted, ["https://home.example.com"])
    holder = "unknown"; contacted = []
    assert.equal((await custom_api_route(request, env, async () => { throw Error("Must not fetch") })).status, 503)
    assert.equal(contacted.length, 0)
})
