import { test } from "node:test"
import assert from "node:assert/strict"
import { trigger_pipeline } from "../../../../src/action/operator/pipeline.ts"
import { verify_origin } from "../../../../shared/sign.ts"

const signal = { project: "demo", repository: "team/demo", branch: "staging" as const, commit: "a".repeat(40) }, secret = "synthetic-actions-dispatch-secret-with-32-characters"
function fixture(states: string[], accepted = signal.commit) {
    let time = Date.now(), status = 0, calls = 0
    const request = async (request: Request) => {
        calls++
        assert.equal(request.credentials, "omit"); assert.equal(request.redirect, "error")
        if (request.method === "POST") {
            assert.equal(request.url, "https://staging.example.com/api/_/pipeline/sync")
            assert(await verify_origin(request, secret, new Map(), time))
            assert.deepEqual(await request.json(), signal)
            return Response.json({ data: { commit: accepted, branch: "staging" } }, { status: 202 })
        }
        assert.equal(request.url, "https://staging.example.com/api/_/pipeline/runs?project=demo&branch=staging")
        assert(await verify_origin(request, secret, new Map(), time))
        return Response.json({ runs: [{ commit: signal.commit, ref: "refs/heads/master", state: "passed" }, { commit: signal.commit, ref: "refs/heads/staging", state: states[Math.min(status++, states.length - 1)], deployed: true }] })
    }
    return { options: { origin: "https://staging.example.com", secret, signal, request, now: () => time, pause: async () => { time += 1000 }, timeout_ms: 3000 }, calls: () => calls }
}

test("Actions signs only the branch signal and waits for its exact commit and branch", async () => {
    const f = fixture(["running", "passed"])
    assert.deepEqual(await trigger_pipeline(f.options), { status: "passed", commit: signal.commit, deployed: true })
    assert.equal(f.calls(), 3)
    const newer = fixture([], "b".repeat(40))
    assert.deepEqual(await trigger_pipeline(newer.options), { status: "superseded", commit: "b".repeat(40) }); assert.equal(newer.calls(), 1)
})

test("failed or never-completing runs fail the job and invalid origins never receive a signature", async () => {
    await assert.rejects(trigger_pipeline(fixture(["failed"]).options), /pipeline failed/)
    await assert.rejects(trigger_pipeline(fixture(["running"]).options), /Timed out/)
    for (const origin of ["http://example.com", "https://user:private@example.com", "https://example.com/other"]) {
        const f = fixture([])
        await assert.rejects(trigger_pipeline({ ...f.options, origin })); assert.equal(f.calls(), 0)
    }
})
