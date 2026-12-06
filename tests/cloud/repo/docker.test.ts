/* OCI pull contracts: mutable tags, immutable digests, repository isolation and anonymous write rejection. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { registry_route, type Registry_Env } from "../../../cloud/repo/docker.ts"

const digest = `sha256:${"a".repeat(64)}`
const index = JSON.stringify({ schema: 1, tags: { latest: digest }, manifests: { [digest]: "application/vnd.oci.image.index.v1+json" }, blobs: [digest] })
const values: Record<string, string> = { "repos/jazu/index.json": index, [`blobs/sha256/${digest.slice(7)}`]: "{}" }
const env: Registry_Env = { DOMAIN: "repo.jasouza.com", BLOBS: {
    async get(key, options) {
        const text = values[key]
        if (text === undefined) return null
        const ranged = options?.range?.has("range"), body = ranged ? text.slice(0, 1) : text
        // R2 can include a full-object range even when no Range header was requested.
        return { size: text.length, httpEtag: '\"test\"', range: { offset: 0, length: body.length }, body: new Response(body).body!, text: async () => text }
    },
    async head(key) { const text = values[key]; return text === undefined ? null : { size: text.length, httpEtag: '"test"' } },
} }
const request = (path: string, method = "GET") => registry_route(new Request(`https://${env.DOMAIN}/v2/${path}`, { method }), env)

test("OCI pulls resolve tags and immutable digests, support HEAD and isolate repositories", async () => {
    assert.equal((await request("")).status, 200)
    const tag = await request("jazu/manifests/latest")
    assert.equal(tag.status, 200)
    assert.equal(tag.headers.get("docker-content-digest"), digest)
    assert.equal(tag.headers.get("cache-control"), "no-store")
    assert.match((await request(`jazu/manifests/${digest}`)).headers.get("cache-control")!, /immutable/)
    const head = await request(`jazu/blobs/${digest}`, "HEAD")
    assert.equal(head.headers.get("content-length"), "2")
    assert.equal(await head.text(), "")
    assert.equal((await request(`other/blobs/${digest}`)).status, 404)
    assert.equal((await request(`jazu/blobs/sha256:${"b".repeat(64)}`)).status, 404)
    assert.deepEqual(await (await request("jazu/tags/list")).json(), { name: "jazu", tags: ["latest"] })
})

test("OCI registry rejects public writes and foreign hosts", async () => {
    assert.equal((await request("jazu/blobs/uploads/", "POST")).status, 405)
    assert.equal((await registry_route(new Request("https://evil.example/v2/"), env)).status, 404)
})

// Distribution links must retain every platform's manifest/layers before any public tag index is switched.
import { createHash } from "node:crypto"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { registry_indexes } from "../../../src/action/operator/container/publish_registry.ts"

test("release indexes retain platform manifests and reject references to absent blobs", () => {
    const storage = mkdtempSync(join(tmpdir(), "jazu_registry_"))
    const base = join(storage, "docker/registry/v2")
    const put = (path: string, value: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, value) }
    const blob = (value: string) => {
        const hash = createHash("sha256").update(value).digest("hex")
        put(join(base, "blobs/sha256", hash.slice(0, 2), hash, "data"), value)
        return `sha256:${hash}`
    }
    try {
        const layer = blob("layer bytes")
        const manifest = blob(JSON.stringify({ mediaType: "application/vnd.oci.image.manifest.v1+json", layers: [{ digest: layer }] }))
        const list = blob(JSON.stringify({ mediaType: "application/vnd.oci.image.index.v1+json", manifests: [{ digest: manifest }] }))
        const repository = join(base, "repositories/team/jazu")
        put(join(repository, "_layers/sha256", layer.slice(7), "link"), layer)
        for (const digest of [manifest, list]) put(join(repository, "_manifests/revisions/sha256", digest.slice(7), "link"), digest)
        put(join(repository, "_manifests/tags/latest/current/link"), list)
        const result = registry_indexes(storage).indexes["team/jazu"]
        assert.equal(result.tags.latest, list)
        assert.equal(Object.keys(result.manifests).length, 2)
        assert.ok(result.blobs.includes(layer))
        put(join(repository, "_layers/sha256", "b".repeat(64), "link"), `sha256:${"b".repeat(64)}`)
        assert.throws(() => registry_indexes(storage), /Missing or invalid/)
    } finally { rmSync(storage, { recursive: true, force: true }) }
})


test("R2 full-object metadata stays HTTP 200 while explicit byte ranges receive 206", async () => {
    const path = `https://${env.DOMAIN}/v2/jazu/blobs/${digest}`
    const full = await registry_route(new Request(path), env)
    assert.equal(full.status, 200)
    assert.equal(full.headers.get("content-range"), null)
    const partial = await registry_route(new Request(path, { headers: { range: "bytes=0-0" } }), env)
    assert.equal(partial.status, 206)
    assert.equal(partial.headers.get("content-range"), "bytes 0-0/2")
    assert.equal(await partial.text(), "{")
})

test("an explicit legacy host preserves pulls but refuses other hosts and writes", async () => {
    const legacy = { ...env, LEGACY_DOMAIN: "registry.jasouza.com" }
    assert.equal((await registry_route(new Request("https://registry.jasouza.com/v2/jazu/manifests/latest"), legacy)).status, 200)
    assert.equal((await registry_route(new Request("https://registry.jasouza.com/v2/jazu/blobs/uploads/", { method: "POST" }), legacy)).status, 405)
    assert.equal((await registry_route(new Request("https://other.jasouza.com/v2/"), legacy)).status, 404)
    assert.equal((await registry_route(new Request("https://registry.jasouza.com/v2/"), env)).status, 404)
})
