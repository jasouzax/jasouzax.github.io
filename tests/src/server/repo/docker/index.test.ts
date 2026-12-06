import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname, resolve, basename } from "node:path"
import { once } from "node:events"
import { registry_response } from "../../../../../src/server/repo/docker/index.ts"
import { hash_token, load_server_config, repository_path } from "../../../../../src/server/config/repositories.ts"
import { make_throttle } from "../../../../../src/server/repo/git/http.ts"
import { personal_server } from "../../../../../src/server/repo/index.ts"
import { personal_registry } from "../../../../../cloud/repo/registry.ts"
import { sign_origin } from "../../../../../shared/sign.ts"
import type { worker_env } from "../../../../../cloud/router/index.ts"

const digest = (value: Uint8Array | string) => `sha256:${createHash("sha256").update(value).digest("hex")}`
const content_type = "application/vnd.oci.image.manifest.v1+json"
const basic = (user: string) => `Basic ${Buffer.from(`${user}:test-${user}-token`).toString("base64")}`
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "jazu-oci-")), file = join(root, "server.json")
    writeFileSync(file, JSON.stringify({ repos_dir: "repos", state_dir: "state", site: { project: "demo", dir: "site", branch: "staging" },
        projects: { privateproj: { visibility: "private", active: true }, other: { visibility: "public", active: true }, archived: { visibility: "public", active: false } },
        collaborators: Object.fromEntries(["owner", "writer", "reader"].map(user => [user, { role: user === "owner" ? "owner" : user === "writer" ? "write" : "read", token_hash: hash_token(`test-${user}-token`), email: `${user}@example.invalid` }])) }))
    const config = load_server_config(file), throttle = make_throttle(100)
    config.projects.privateproj.collaborators = ["owner@example.invalid"]
    for (const id of ["demo", "privateproj", "other", "archived"]) { const path = repository_path(config, id); mkdirSync(path, { recursive: true }); writeFileSync(join(path, "HEAD"), "ref: refs/heads/staging\n") }
    const request = (path: string, method = "GET", body?: BodyInit, user?: string, headers: Record<string, string> = {}) => registry_response(new Request(`https://repo.example.com/v2/${path}`, { method, headers: { ...(user ? { authorization: basic(user) } : {}), ...headers }, ...(body === undefined ? {} : { body }) }), config, throttle)
    const close = () => { assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith("jazu-oci-")); rmSync(root, { recursive: true, force: true }) }
    return { root, config, throttle, request, close }
}
function manifest(config: Uint8Array, layer: Uint8Array, extra = {}) {
    return Buffer.from(JSON.stringify({ schemaVersion: 2, mediaType: content_type, config: { mediaType: "application/vnd.oci.image.config.v1+json", digest: digest(config), size: config.length }, layers: [{ mediaType: "application/vnd.oci.image.layer.v1.tar+gzip", digest: digest(layer), size: layer.length }], ...extra }))
}

test("OCI chunked upload survives a handler restart, verifies digests and streams complete/ranged pulls", async () => {
    const f = fixture(), config = Buffer.from("{}"), layer = Buffer.from("binary-layer-0123456789")
    try {
        assert.equal((await f.request("", "GET")).status, 401)
        assert.equal((await f.request("", "GET", undefined, "owner")).status, 200)
        assert.equal((await f.request("demo/blobs/uploads/", "POST")).status, 401)
        const start = await f.request("demo/blobs/uploads/", "POST", undefined, "writer")
        assert.equal(start.status, 202)
        const location = start.headers.get("location")!.slice(4)
        assert.equal((await f.request(location, "PATCH", layer.subarray(0, 5), "writer", { "content-range": "0-4", "content-length": "5" })).status, 202)
        const resumed = await registry_response(new Request(`https://repo.example.com/v2/${location}`, { headers: { authorization: basic("writer") } }), load_server_config(f.config.file), make_throttle())
        assert.equal(resumed.status, 204); assert.equal(resumed.headers.get("range"), "0-4")
        const wrong = await f.request(location, "PATCH", Buffer.from("bad"), "writer", { "content-range": "0-2" })
        assert.equal(wrong.status, 416); assert.equal(wrong.headers.get("range"), "0-4")
        assert.equal((await f.request(location, "PATCH", Buffer.from("xx"), "writer", { "content-range": "5-7", "content-length": "3" })).status, 400)
        assert.equal((await f.request(location)).status, 401)
        assert.equal((await f.request(location, "GET", undefined, "owner")).status, 404)
        const finished = await f.request(`${location}?digest=${digest(layer)}`, "PUT", layer.subarray(5), "writer", { "content-range": `5-${layer.length - 1}` })
        assert.equal(finished.status, 201)
        assert.equal(finished.headers.get("docker-content-digest"), digest(layer))
        assert.equal((await f.request(`demo/blobs/uploads/?digest=${digest(config)}`, "POST", config, "writer")).status, 201)
        const data = manifest(config, layer)
        const pushed = await f.request("demo/manifests/latest", "PUT", data, "writer", { "content-type": content_type })
        assert.equal(pushed.status, 201); assert.equal(pushed.headers.get("docker-content-digest"), digest(data))
        assert.deepEqual(await (await f.request("demo/manifests/latest")).json(), JSON.parse(data.toString()))
        assert.equal(Buffer.compare(Buffer.from(await (await f.request(`demo/blobs/${digest(layer)}`)).arrayBuffer()), layer), 0)
        const partial = await f.request(`demo/blobs/${digest(layer)}`, "GET", undefined, undefined, { range: "bytes=2-6" })
        assert.equal(partial.status, 206); assert.equal(partial.headers.get("content-range"), `bytes 2-6/${layer.length}`)
        assert.equal(await partial.text(), layer.subarray(2, 7).toString())
        const suffix = await f.request(`demo/blobs/${digest(layer)}`, "GET", undefined, undefined, { range: "bytes=-3" })
        assert.equal(await suffix.text(), layer.subarray(-3).toString())
        const head = await f.request(`demo/blobs/${digest(layer)}`, "HEAD")
        assert.equal(await head.text(), ""); assert.equal(head.headers.get("content-length"), String(layer.length))
        assert.equal((await f.request(`demo/blobs/${digest(layer)}`, "GET", undefined, undefined, { "if-none-match": `"${digest(layer)}"` })).status, 304)
        assert.equal((await f.request(`demo/blobs/${digest(layer)}`, "GET", undefined, undefined, { range: "bytes=999-" })).status, 416)
        assert.equal((await f.request(`other/blobs/${digest(layer)}`)).status, 404)
        assert.deepEqual(await (await f.request("demo/tags/list")).json(), { name: "demo", tags: ["latest"] })
    } finally { f.close() }
})

test("OCI refuses malformed or foreign uploads, missing descriptors and insufficient project roles", async () => {
    const f = fixture(), blob = Buffer.from("hello")
    try {
        for (const name of ["reader", undefined]) assert.equal((await f.request("demo/blobs/uploads/", "POST", undefined, name)).status, name ? 403 : 401)
        assert.equal((await f.request("archived/blobs/uploads/", "POST", undefined, "owner")).status, 403)
        assert.equal((await f.request("privateproj/blobs/uploads/", "POST", undefined, "writer")).status, 404)
        assert.equal((await f.request("privateproj/tags/list")).status, 401)
        assert.equal((await f.request("unknown/tags/list")).status, 401)
        assert.equal((await f.request(`demo/blobs/uploads/?digest=sha256:${"0".repeat(64)}`, "POST", blob, "owner")).status, 400)
        assert.equal((await f.request(`demo/blobs/${digest(blob)}`)).status, 404)
        const start = await f.request("privateproj/blobs/uploads/", "POST", undefined, "owner"), path = start.headers.get("location")!.slice(4)
        assert.equal((await f.request(path, "DELETE", undefined, "owner")).status, 204)
        assert.equal((await f.request(path, "GET", undefined, "owner")).status, 404)
        const missing = manifest(Buffer.from("{}"), blob)
        const rejected = await f.request("demo/manifests/latest", "PUT", missing, "owner", { "content-type": content_type })
        assert.equal(rejected.status, 400); assert.equal((await rejected.json() as any).errors[0].code, "MANIFEST_BLOB_UNKNOWN")
        assert.equal((await f.request("demo/manifests/latest", "PUT", "{bad", "owner", { "content-type": content_type })).status, 400)
        assert.equal((await f.request("demo/manifests/latest", "PUT", "{}", "owner", { "content-type": "text/html" })).status, 415)
        assert.equal((await f.request("demo/blobs/uploads/?digest=bad", "POST", blob, "owner")).status, 400)
        assert.equal((await f.request("demo/blobs/uploads/", "POST", blob, "owner")).status, 413)
    } finally { f.close() }
})

test("interrupted upload chunks roll back their bytes and a digest failure can finalize without reuploading", async () => {
    const f = fixture(), blob = Buffer.from("retained bytes")
    try {
        const start = await f.request("demo/blobs/uploads/", "POST", undefined, "owner"), location = start.headers.get("location")!.slice(4)
        assert.equal((await f.request(location, "PATCH", blob, "owner")).status, 202)
        const body = new ReadableStream({ start(controller) { controller.enqueue(Buffer.from("unfinished")); setTimeout(() => controller.error(Error("interrupted")), 30) } })
        const broken = await registry_response(new Request(`https://repo.example.com/v2/${location}`, { method: "PATCH", headers: { authorization: basic("owner") }, body, duplex: "half" } as RequestInit), f.config, f.throttle)
        assert.equal(broken.status, 503)
        assert.equal((await f.request(location, "GET", undefined, "owner")).headers.get("range"), `0-${blob.length - 1}`)
        assert.equal((await f.request(`${location}?digest=sha256:${"0".repeat(64)}`, "PUT", undefined, "owner")).status, 400)
        assert.equal((await f.request(`${location}?digest=${digest(blob)}`, "PUT", undefined, "owner")).status, 201)
        assert.equal(await (await f.request(`demo/blobs/${digest(blob)}`)).text(), blob.toString())
    } finally { f.close() }
})

test("Docker bearer grants intersect requested scopes, recheck policy and revoke with the long-lived token", async () => {
    const f = fixture()
    try {
        const issued = await (await f.request("token?scope=repository:demo:pull,push&scope=repository:missing:pull&scope=repository:demo:pull", "GET", undefined, "owner")).json() as any
        assert.match(issued.token, /^[A-Za-z0-9_-]{43}$/); assert.equal(issued.expires_in, 300)
        assert.ok(!JSON.stringify(issued).includes("test-owner-token"))
        const headers = { authorization: `Bearer ${issued.token}` }
        assert.equal((await f.request("demo/blobs/uploads/", "POST", undefined, undefined, headers)).status, 202)
        assert.equal((await f.request("other/tags/list", "GET", undefined, undefined, headers)).status, 403)
        const reader = await (await f.request("token?scope=repository:demo:pull,push", "GET", undefined, "reader")).json() as any
        assert.equal((await f.request("demo/tags/list", "GET", undefined, undefined, { authorization: `Bearer ${reader.token}` })).status, 200)
        assert.equal((await f.request("demo/blobs/uploads/", "POST", undefined, undefined, { authorization: `Bearer ${reader.token}` })).status, 403)
        const anonymous = await (await f.request("token?scope=repository:other:pull")).json() as any
        assert.equal((await f.request("other/tags/list", "GET", undefined, undefined, { authorization: `Bearer ${anonymous.token}` })).status, 200)
        f.config.projects.other.visibility = "private"
        assert.equal((await f.request("other/tags/list", "GET", undefined, undefined, { authorization: `Bearer ${anonymous.token}` })).status, 401)
        f.config.collaborators.owner.token_hash = hash_token("rotated-owner-token")
        assert.equal((await f.request("demo/tags/list", "GET", undefined, undefined, headers)).status, 401)
    } finally { f.close() }
})

test("OCI tags, multi-platform indexes and referrers retain exact bytes and persist deletions", async () => {
    const f = fixture(), config = Buffer.from("{}"), layer = Buffer.from("layer")
    try {
        for (const blob of [config, layer]) assert.equal((await f.request(`demo/blobs/uploads/?digest=${digest(blob)}`, "POST", blob, "owner")).status, 201)
        const data = manifest(config, layer)
        for (const tag of ["z", "a", "__proto__"]) assert.equal((await f.request(`demo/manifests/${tag}`, "PUT", data, "owner", { "content-type": content_type })).status, 201)
        const first = await f.request("demo/tags/list?n=2")
        assert.deepEqual((await first.json() as any).tags, ["__proto__", "a"]); assert.match(first.headers.get("link")!, /last=a/)
        assert.deepEqual((await (await f.request("demo/tags/list?n=2&last=a")).json() as any).tags, ["z"])
        const index_type = "application/vnd.oci.image.index.v1+json", descriptor = { digest: digest(data), size: data.length, mediaType: content_type }
        const multi = Buffer.from(JSON.stringify({ schemaVersion: 2, mediaType: index_type, manifests: [{ ...descriptor, platform: { architecture: "arm64", os: "linux" } }] }))
        assert.equal((await f.request("demo/manifests/multi", "PUT", multi, "owner", { "content-type": index_type })).status, 201)
        assert.equal(await (await f.request("demo/manifests/multi")).text(), multi.toString())
        const attached = manifest(config, layer, { subject: { ...descriptor, digest: `sha256:${"f".repeat(64)}` }, artifactType: "application/test-signature" })
        assert.equal((await f.request("demo/manifests/signature", "PUT", attached, "owner", { "content-type": content_type })).status, 201)
        const refs = await f.request(`demo/referrers/sha256:${"f".repeat(64)}?artifactType=application/test-signature`)
        assert.equal(refs.headers.get("oci-filters-applied"), "artifactType"); assert.equal((await refs.json() as any).manifests[0].digest, digest(attached))
        assert.equal((await f.request("demo/manifests/a", "DELETE", undefined, "owner")).status, 202)
        assert.equal((await f.request("demo/manifests/a")).status, 404)
        assert.equal((await f.request(`demo/manifests/${digest(data)}`)).status, 200)
        assert.equal((await f.request(`demo/manifests/${digest(data)}`, "DELETE", undefined, "owner")).status, 202)
        assert.equal((await f.request("demo/manifests/z")).status, 404)
    } finally { f.close() }
})

test("signed OCI edge routing streams into a real listener, rejects forged proofs and keeps token challenges", async () => {
    const f = fixture(), secret = "registry-origin-test-secret-with-32-characters"
    const server = personal_server({ config: f.config, secret, repositories: {}, port: 0, roles: ["repo"] })
    await once(server, "listening")
    const origin = `http://127.0.0.1:${(server.address() as any).port}`
    const env = { DOMAIN: "example.com", PAGES_ORIGIN: "https://pages.example.dev", PERSONAL_ORIGIN: origin, ORIGIN_HMAC_SECRET: secret } as worker_env
    let forwarded = 0
    const upstream = async (request: Request) => { forwarded++; assert.equal(request.headers.get("cookie"), null); assert.equal(request.headers.get("x-jazu-client"), "registry"); return fetch(request) }
    try {
        const blob = Buffer.from("streamed registry layer")
        const upload = await personal_registry(new Request(`https://repo.example.com/v2/demo/blobs/uploads/?digest=${digest(blob)}`, { method: "POST", headers: { authorization: basic("owner"), cookie: "private-browser-cookie", "content-type": "application/octet-stream" }, body: blob }), env, upstream)
        assert.equal(upload.status, 201)
        assert.equal(upload.headers.get("location"), `/v2/demo/blobs/${digest(blob)}`)
        const pull = await personal_registry(new Request(`https://repo.example.com/v2/demo/blobs/${digest(blob)}`), env, upstream)
        assert.equal(await pull.text(), blob.toString())
        const denied = await personal_registry(new Request("https://repo.example.com/v2/privateproj/tags/list"), env, upstream)
        assert.equal(denied.status, 401); assert.match(denied.headers.get("www-authenticate")!, /Bearer realm="https:\/\/repo.example.com\/v2\/token"/)
        assert.equal((await fetch(`${origin}/v2/`)).status, 401)
        const target = new Request(`${origin}/v2/`), proof = await sign_origin(target, secret, "registry", Date.now(), "stream")
        proof.set("authorization", basic("owner"))
        assert.equal((await fetch(target, { headers: proof })).status, 200)
        assert.equal((await fetch(target, { headers: proof })).status, 401)
        const bound = await sign_origin(target, secret, "registry")
        assert.equal((await fetch(target, { headers: bound })).status, 401)
        assert.equal(forwarded, 3)
    } finally { await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }); f.close() }
})
