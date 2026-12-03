import { test } from "node:test"
import assert from "node:assert/strict"
import { pipeline_route, pipeline_status } from "../../../cloud/api/pipeline.ts"
import { sign_origin, verify_origin } from "../../../shared/sign.ts"
import { public_repository_catalog } from "../../../shared/content/repo/catalog.ts"
import { repo_sources } from "../../../shared/content/repo.ts"
import type { worker_env } from "../../../cloud/router/index.ts"
import { route } from "../../../cloud/router/index.ts"

const dispatch_secret = "synthetic-dispatch-secret-at-least-32-characters", origin_secret = "synthetic-origin-secret-at-least-32-characters"
const body = { project: "demo", repository: "team/demo", branch: "staging", commit: "a".repeat(40) }
async function fixture() {
    const entry = (await public_repository_catalog(new Map([["demo", { private: false, pipelines: {}, sources: repo_sources("https://github.com/team/demo.git") }]]))).demo
    return { DOMAIN: "staging.example.com", PAGES_ORIGIN: "https://stage.pages.dev", PIPELINE_BRANCH: "staging", PIPELINE_SECRET: dispatch_secret, ORIGIN_HMAC_SECRET: origin_secret, PERSONAL_ORIGIN: "https://stage-server.example.net", REPOSITORIES: { get: async (key: string) => key === "repo:demo" ? JSON.stringify(entry) : null } } as worker_env
}
async function signal(value: unknown = body, secret = dispatch_secret, now = Date.now()) {
    const request = new Request("https://staging.example.com/api/_/pipeline/sync", { method: "POST", body: JSON.stringify(value) })
    return new Request(request, { headers: { ...Object.fromEntries(await sign_origin(request, secret, "github-actions", now)), authorization: "Bearer visitor", cookie: "private" } })
}

test("Actions signals bind body, time and branch and forward only a fresh origin signature", async () => {
    const env = await fixture(), request = await signal(), replay = request.clone()
    const response = await pipeline_route(request, env, async forwarded => {
        assert.equal(forwarded.url, "https://stage-server.example.net/pipeline/sync")
        assert.equal(forwarded.headers.get("x-jazu-client"), "pipeline-sync")
        assert.equal(forwarded.headers.get("authorization"), null); assert.equal(forwarded.headers.get("cookie"), null)
        assert(await verify_origin(forwarded, origin_secret, new Map()))
        assert.deepEqual(await forwarded.json(), body)
        return Response.json({ data: { commit: body.commit, status: "imported" } }, { status: 202 })
    })
    assert.equal(response.status, 202)
    assert.equal((await pipeline_route(replay, env, async () => assert.fail())).status, 403)
    for (const request of [await signal(body, "wrong-secret"), await signal(body, dispatch_secret, Date.now() - 120000)]) assert.equal((await pipeline_route(request, env, async () => assert.fail())).status, 403)
    assert.equal((await pipeline_route(await signal({ ...body, branch: "master" }), env, async () => assert.fail())).status, 400)
    assert.equal((await pipeline_route(await signal({ ...body, command: "untrusted" }), env, async () => assert.fail())).status, 400)
})

test("private, undeclared and mismatched sources never reach the node; payloads and redirects are bounded", async () => {
    const env = await fixture()
    for (const change of [{ project: "private" }, { repository: "other/repository" }]) assert.equal((await pipeline_route(await signal({ ...body, ...change }), env, async () => assert.fail())).status, 404)
    assert.equal((await pipeline_route(new Request("https://staging.example.com/api/_/pipeline/sync", { method: "POST", body: "x".repeat(2049) }), env, async () => assert.fail())).status, 413)
    assert.equal((await pipeline_route(await signal(), env, async () => new Response(null, { status: 307, headers: { location: "https://elsewhere.example.net" } }))).status, 503)
    assert.equal((await pipeline_route(await signal(), { ...env, PIPELINE_SECRET: undefined }, async () => assert.fail())).status, 503)
})

test("signed status stays on the configured branch and uses only the ordinary public run projection", async () => {
    const env = await fixture()
    const get = async (query = "project=demo&branch=staging") => {
        const request = new Request(`https://staging.example.com/api/_/pipeline/runs?${query}`)
        return new Request(request, { headers: await sign_origin(request, dispatch_secret, "github-actions") })
    }
    const response = await pipeline_status(await get(), env, async forwarded => {
        assert.equal(forwarded.url, "https://stage-server.example.net/ci/demo/runs?branch=staging")
        assert.equal(forwarded.headers.get("x-jazu-client"), "public")
        assert(await verify_origin(forwarded, origin_secret, new Map()))
        return Response.json({ runs: [{ commit: body.commit, ref: "refs/heads/staging", state: "passed" }] })
    })
    assert.equal(response.status, 200)
    assert.equal((await pipeline_status(await get("project=demo&branch=master"), env, async () => assert.fail())).status, 400)
    assert.equal((await pipeline_status(await get("project=private&branch=staging"), env, async () => assert.fail())).status, 404)
    assert.equal((await pipeline_status(new Request("https://staging.example.com/api/_/pipeline/runs?project=demo&branch=staging"), env, async () => assert.fail())).status, 403)
})

test("website routing preserves Actions signatures and dispatches the pipeline API with its configured origin", async () => {
    const env = await fixture()
    const response = await route(await signal(), env, async forwarded => {
        assert.equal(forwarded.url, "https://stage-server.example.net/pipeline/sync")
        assert(await verify_origin(forwarded, origin_secret, new Map()))
        return Response.json({ data: { commit: body.commit, branch: "staging" } }, { status: 202 })
    })
    assert.equal(response.status, 202)
    const request = new Request("https://staging.example.com/api/_/pipeline/runs?project=demo&branch=staging")
    const status = await route(new Request(request, { headers: await sign_origin(request, dispatch_secret, "github-actions") }), env, async forwarded => {
        assert.equal(forwarded.url, "https://stage-server.example.net/ci/demo/runs?branch=staging")
        return Response.json({ runs: [] })
    })
    assert.equal(status.status, 200)
})
