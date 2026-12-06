import { test } from "node:test"
import assert from "node:assert/strict"
import { personal_registry } from "../../../cloud/repo/registry.ts"
import { public_repository_catalog } from "../../../shared/content/repo/catalog.ts"
import { repo_sources } from "../../../shared/content/repo.ts"
import type { worker_env } from "../../../cloud/router/index.ts"

async function environment(): Promise<worker_env> {
    const catalog = await public_repository_catalog(new Map([["demo", { private: false, pipelines: {}, sources: repo_sources("docker:registry.example.net/team/demo") }]]))
    return { DOMAIN: "example.com", PAGES_ORIGIN: "https://pages.example.net", PERSONAL_ORIGIN: "https://node.example.net", ORIGIN_HMAC_SECRET: "test-origin-secret-with-more-than-32-characters", REPOSITORIES: { get: async key => key === "repo:demo" ? JSON.stringify(catalog.demo) : null } }
}
const request = (path: string, init: RequestInit = {}) => new Request(`https://repo.example.com/v2/${path}`, init)

test("anonymous OCI reads fall back only after origin failure and never leak browser or node credentials", async () => {
    const env = await environment(), calls: string[] = []
    const result = await personal_registry(request("demo/manifests/latest", { headers: { cookie: "browser-private", "CF-Access-Client-Secret": "visitor-secret" } }), env, async outgoing => {
        calls.push(outgoing.url)
        assert.equal(outgoing.headers.get("cookie"), null)
        if (outgoing.url.startsWith(env.PERSONAL_ORIGIN!)) return new Response(null, { status: 503 })
        assert.equal(outgoing.url, "https://registry.example.net/v2/team/demo/manifests/latest")
        for (const name of ["authorization", "x-jazu-signature", "CF-Access-Client-Secret"]) assert.equal(outgoing.headers.get(name), null)
        return new Response("published fallback", { headers: { "content-type": "application/vnd.oci.image.manifest.v1+json" } })
    })
    assert.equal(result.status, 200); assert.equal(await result.text(), "published fallback"); assert.equal(calls.length, 2)
})

test("registry credentials, writes, denials and unknown objects never trigger provider fallback", async () => {
    const env = await environment()
    for (const [init, status] of [[{ headers: { authorization: "Basic private-credentials" } }, 503], [{ method: "PUT", body: "private upload" }, 503], [{}, 401], [{}, 404]] as [RequestInit, number][]) {
        let calls = 0
        const result = await personal_registry(request("demo/manifests/latest", init), env, async outgoing => {
            calls++; assert.equal(new URL(outgoing.url).origin, env.PERSONAL_ORIGIN)
            return new Response(null, { status })
        })
        assert.equal(result.status, status); assert.equal(calls, 1)
    }
})

test("origin redirects cannot move registry credentials or upload destinations outside the public registry", async () => {
    const env = await environment()
    for (const [status, location] of [[307, "https://evil.example/upload"], [202, "https://node.example.net/v2/demo/blobs/uploads/id"], [202, "//evil.example/v2/demo/blobs/uploads/id"]] as const) {
        const result = await personal_registry(request("demo/blobs/uploads/", { method: "POST", headers: { authorization: "Basic private" } }), env,
            async () => new Response(null, { status, headers: { location, "set-cookie": "node-private" } }))
        assert.equal(result.status, 503); assert.equal(result.headers.get("set-cookie"), null)
    }
    const safe = await personal_registry(request("demo/blobs/uploads/", { method: "POST" }), env,
        async () => new Response(null, { status: 202, headers: { location: "/v2/demo/blobs/uploads/id", "set-cookie": "node-private" } }))
    assert.equal(safe.status, 202); assert.equal(safe.headers.get("set-cookie"), null)
})
