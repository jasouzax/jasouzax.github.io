import { test } from "node:test"
import assert from "node:assert/strict"
import { static_object } from "../../../cloud/router/assets.ts"
import type { worker_env } from "../../../cloud/router/index.ts"
import { mutable_asset_paths } from "../../../shared/http/assets.ts"

function environment(body = true, range = false): worker_env {
    return { DOMAIN: "example.com", ASSETS: { get: async () => ({
        body: body ? new Response("public bytes").body : null, size: 12, httpEtag: '"version"',
        writeHttpMetadata(headers: Headers) { headers.set("cache-control", "public, max-age=31536000, immutable") },
        ...(range ? { range: { offset: 0, length: 3 } } : {}),
    }) } } as unknown as worker_env
}

test("R2 revalidates catalog bodies and conditional replies despite stored immutable metadata", async () => {
    for (const path of mutable_asset_paths) {
        const response = await static_object(new Request(`https://example.com${path}`), environment(), path.slice(1))
        assert.equal(response?.status, 200); assert.equal(response.headers.get("cache-control"), "no-cache")
        assert.equal(response.headers.get("content-type"), "application/json")
        const conditional = await static_object(new Request(`https://example.com${path}`, { headers: { "if-none-match": '"version"' } }), environment(false), path.slice(1))
        assert.equal(conditional?.status, 304); assert.equal(conditional.headers.get("cache-control"), "no-cache")
        assert.equal(conditional.headers.get("etag"), '"version"')
    }
})

test("fingerprinted assets retain immutable caching, HEAD and byte ranges", async () => {
    const path = "assets/runtime/0123456789abcdef.js"
    const head = await static_object(new Request(`https://example.com/${path}`, { method: "HEAD" }), environment(), path)
    assert.equal(await head?.text(), ""); assert.match(head!.headers.get("cache-control")!, /immutable/)
    const partial = await static_object(new Request(`https://example.com/${path}`, { headers: { range: "bytes=0-2" } }), environment(true, true), path)
    assert.equal(partial?.status, 206); assert.equal(partial.headers.get("content-range"), "bytes 0-2/12")
    assert.match(partial.headers.get("cache-control")!, /immutable/)
})
