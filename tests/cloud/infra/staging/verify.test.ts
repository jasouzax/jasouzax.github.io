import { test } from "node:test"
import assert from "node:assert/strict"
import { verify_staging_release } from "../../../../cloud/infra/staging/verify.ts"

function fixture(options: { mismatch?: boolean, wrong_worker?: boolean, rollback_failure?: boolean, concurrent?: boolean, foreign_preview?: boolean, preview_only?: boolean, wrong_branch?: boolean, rollback_response_failure?: boolean } = {}) {
    const current = { id: "a".repeat(32), url: "https://new.jazu-staging.pages.dev/", environment: "production", created_on: "2026-12-03T00:00:00Z", latest_stage: { status: "success" }, deployment_trigger: { metadata: { branch: "staging", commit_hash: "a".repeat(40) } } }
    if (options.foreign_preview) current.url = "https://production.pages.dev/"
    const previous = { ...current, id: "b".repeat(32), url: "https://old.jazu-staging.pages.dev/", created_on: "2026-12-02T00:00:00Z", deployment_trigger: { metadata: { branch: "staging", commit_hash: "b".repeat(40) } } }
    let active = current, writes: string[] = []
    const request: typeof fetch = async (input, init) => {
        const url = new URL(String(input))
        if (url.hostname === "api.cloudflare.com") {
            assert.equal(new Headers(init?.headers).get("authorization"), "Bearer synthetic-token")
            assert(url.pathname.startsWith(`/client/v4/accounts/${"c".repeat(32)}/`))
            if (init?.method === "POST") {
                assert.match(url.pathname, /\/pages\/projects\/jazu-staging\/deployments\/[ab]{32}\/rollback$/)
                writes.push(url.pathname)
                active = url.pathname.includes(previous.id) ? previous : current
                if (options.rollback_response_failure && active === previous) return Response.json({ success: false }, { status: 503 })
                if (options.concurrent && active === previous) active = { ...current, id: "d".repeat(32) }
                return Response.json({ success: true, result: active })
            }
            const result = url.pathname.endsWith("/settings") ? { bindings: [{ name: "DOMAIN", text: options.wrong_worker ? "jasouza.com" : "staging.jasouza.com" }, { name: "PAGES_ORIGIN", text: "https://jazu-staging.pages.dev" }] }
                : url.pathname.endsWith("/deployments") ? [{ ...previous, environment: "preview" }, ...(options.preview_only ? [] : [previous])]
                : { name: "jazu-staging", production_branch: options.wrong_branch ? "master" : "staging", subdomain: "jazu-staging.pages.dev", canonical_deployment: options.mismatch ? previous : active, latest_deployment: current }
            return Response.json({ success: true, result })
        }
        assert.equal(new Headers(init?.headers).get("authorization"), null)
        assert(["staging.jasouza.com", "jazu-staging.pages.dev", "new.jazu-staging.pages.dev", "old.jazu-staging.pages.dev"].includes(url.hostname))
        const html = url.hostname.startsWith("old.") ? "old" : url.hostname.startsWith("new.") ? "new" : active === previous ? options.rollback_failure ? "wrong" : "old" : "new"
        return new Response(html, { headers: { "content-type": "text/html" } })
    }
    return { inputs: { account: "c".repeat(32), token: "synthetic-token", commit: current.deployment_trigger.metadata.commit_hash, rollback: true, request, pause: async () => {} }, writes, active: () => active }
}

test("staging rollback verifies old HTML then restores the exact newest successful release", async () => {
    const f = fixture(), result = await verify_staging_release(f.inputs)
    assert.equal(result.restored, true); assert.equal(result.rollback_commit, "b".repeat(40))
    assert.equal(f.writes.length, 2); assert.equal(f.active().id, "a".repeat(32))
    const read = fixture(); assert.equal((await verify_staging_release({ ...read.inputs, rollback: false })).commit, "a".repeat(40)); assert.equal(read.writes.length, 0)
})

test("mismatched releases or production Worker bindings fail before any mutation", async () => {
    for (const options of [{ mismatch: true }, { wrong_worker: true }, { wrong_branch: true }, { foreign_preview: true }, { preview_only: true }]) {
        const f = fixture(options); await assert.rejects(verify_staging_release(f.inputs)); assert.equal(f.writes.length, 0)
    }
})

test("failed rollback verification restores the current release, and a concurrent newer release is preserved", async () => {
    const failed = fixture({ rollback_failure: true })
    await assert.rejects(verify_staging_release(failed.inputs), /did not converge/)
    assert.equal(failed.writes.length, 2); assert.equal(failed.active().id, "a".repeat(32))
    const uncertain = fixture({ rollback_response_failure: true })
    await assert.rejects(verify_staging_release(uncertain.inputs), /failed \(503\)/)
    assert.equal(uncertain.writes.length, 2); assert.equal(uncertain.active().id, "a".repeat(32))
    const concurrent = fixture({ concurrent: true })
    await assert.rejects(verify_staging_release(concurrent.inputs), /left untouched/)
    assert.equal(concurrent.writes.length, 1); assert.equal(concurrent.active().id, "d".repeat(32))
})
