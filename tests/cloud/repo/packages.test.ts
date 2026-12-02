import { test } from "node:test"
import assert from "node:assert/strict"
import { public_package_read } from "../../../cloud/repo/packages.ts"
import { public_repository_catalog } from "../../../shared/content/repo/catalog.ts"
import { repo_sources } from "../../../shared/content/repo.ts"
import { route } from "../../../cloud/router/index.ts"

async function environment(sources: string) {
    const catalog = await public_repository_catalog(new Map([["demo", { private: false, pipelines: {}, sources: repo_sources(sources) }]]))
    return { DOMAIN: "example.com", PAGES_ORIGIN: "https://pages.example.net", REPOSITORIES: { get: async (key: string) => key === "repo:demo" ? JSON.stringify(catalog.demo) : null } }
}
const request = (path: string, method = "GET") => new Request(`https://repo.example.com/${path}`, { method, headers: { authorization: "Bearer visitor", cookie: "visitor", "CF-Access-Client-Secret": "private" } })

test("the website Worker serves OCI discovery and project packages on its repository hostname", async () => {
    const env = await environment("npm:demo")
    const discovery = await route(request("v2/"), env)
    assert.equal(discovery.status, 200)
    assert.equal(discovery.headers.get("docker-distribution-api-version"), "registry/2.0")
    const response = await route(request("npm/demo/demo"), env, async outgoing => {
        assert.equal(outgoing.url, "https://registry.npmjs.org/demo")
        assert.equal(outgoing.headers.get("authorization"), null)
        return Response.json({ name: "demo", "dist-tags": { latest: "1.0.0" } })
    })
    assert.equal(response.status, 200)
    assert.equal((await response.json() as { name: string }).name, "demo")
})

test("package protocols select only compatible declarations and preserve signed metadata and bytes", async () => {
    const env = await environment("git:https://github.com/team/demo,npm:@team/demo,pypi:Demo_Package,deb:https://first.example.net/apt,deb:https://second.example.net/apt,rpm:https://rpm.example.net/repo")
    for (const [path, target] of [["npm/demo/@team%2Fdemo", "https://registry.npmjs.org/@team/demo"], ["pypi/demo/simple/demo-package/", "https://pypi.org/simple/demo-package/"], ["apt/demo/dists/stable/InRelease", "https://second.example.net/apt/dists/stable/InRelease"], ["dnf/demo/repodata/repomd.xml.asc", "https://rpm.example.net/repo/repodata/repomd.xml.asc"]]) {
        const response = await public_package_read(request(path), env, async outgoing => {
            for (const name of ["authorization", "cookie", "CF-Access-Client-Secret"]) assert.equal(outgoing.headers.get(name), null)
            if (outgoing.url.startsWith("https://first.")) return new Response(null, { status: 503 })
            assert.equal(outgoing.url, target)
            return new Response(new Uint8Array([0, 255, 17, 32]), { headers: { "content-type": "application/octet-stream", etag: '"signed"', "set-cookie": "upstream-private" } })
        })
        assert.equal(response?.status, 200)
        assert.deepEqual(new Uint8Array(await response!.arrayBuffer()), new Uint8Array([0, 255, 17, 32]))
        assert.equal(response?.headers.get("etag"), '"signed"')
        assert.equal(response?.headers.get("set-cookie"), null)
    }
})

test("private entries, writes, path escapes and external redirects cannot proxy arbitrary resources", async () => {
    const env = await environment("deb:https://packages.example.net/apt,npm:demo")
    for (const [path, method, status] of [["apt/private/dists/stable/Release", "GET", 404], ["apt/demo/dists/stable/Release", "PUT", 405], ["apt/demo/%252e%252e/private", "GET", 400], ["apt/demo/%2f%2fevil.example.net", "GET", 400], ["apt/demo/https:%2f%2fevil.example.net", "GET", 503], ["npm/demo/another-package", "GET", 503]] as const) {
        const response = await public_package_read(request(path, method), env, async outgoing => {
            assert(outgoing.url.startsWith("https://packages.example.net/apt/"))
            return new Response(null, { status: 302, headers: { location: "https://evil.example.net/private" } })
        })
        assert.equal(response?.status, status)
    }
})

test("OCI blob CDN redirects strip registry tokens and retain signed URLs and digest headers", async () => {
    const env = await environment("docker:ghcr.io/team/demo:stable")
    const hash = "sha256:" + "b".repeat(64)
    let calls = 0
    const response = await public_package_read(request(`v2/demo/blobs/${hash}`), env, async outgoing => {
        calls++
        if (calls === 1) return new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer realm="https://ghcr.io/token",service="ghcr.io"' } })
        if (calls === 2) return Response.json({ token: "public.pull.token" })
        if (calls === 3) {
            assert.equal(outgoing.headers.get("authorization"), "Bearer public.pull.token")
            return new Response(null, { status: 307, headers: { location: "https://cdn.example.net/blob?signature=synthetic" } })
        }
        assert.equal(outgoing.url, "https://cdn.example.net/blob?signature=synthetic")
        assert.equal(outgoing.headers.get("authorization"), null)
        return new Response("blob", { headers: { "docker-content-digest": hash } })
    })
    assert.equal(response?.status, 200)
    assert.equal(await response?.text(), "blob")
    assert.equal(calls, 4)
})

test("OCI public bearer exchange requests only pull and never forwards visitor credentials", async () => {
    const env = await environment("docker:alpine")
    const digest = "sha256:" + "a".repeat(64)
    const calls: string[] = []
    const response = await public_package_read(request(`v2/demo/manifests/${digest}`), env, async outgoing => {
        calls.push(outgoing.url)
        assert.equal(outgoing.headers.get("cookie"), null)
        if (calls.length === 1) {
            assert.equal(outgoing.headers.get("authorization"), null)
            return new Response(null, { status: 401, headers: { "www-authenticate": 'Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/alpine:pull,push"' } })
        }
        if (calls.length === 2) {
            assert.equal(new URL(outgoing.url).searchParams.get("scope"), "repository:library/alpine:pull")
            assert.equal(outgoing.headers.get("authorization"), null)
            return Response.json({ token: "public.pull.token" })
        }
        assert.equal(outgoing.headers.get("authorization"), "Bearer public.pull.token")
        return new Response("manifest", { headers: { "docker-content-digest": digest, "content-type": "application/vnd.oci.image.manifest.v1+json" } })
    })
    assert.equal(response?.status, 200)
    assert.equal(await response?.text(), "manifest")
    assert.equal(calls.length, 3)
})
