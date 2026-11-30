import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { inspect_state, activate_state, s3_headers } from "../../../../src/action/cloud/state.ts"
import type { site_config } from "../../../../shared/config.ts"

const config = { base_url: "https://example.com", deploy: { worker_name: "example" } } as site_config
const env = { CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "private-token", R2_ACCESS_KEY_ID: "private-access", R2_SECRET_ACCESS_KEY: "private-secret" }
const state = { version: 4, lineage: "original", serial: 2, resources: [], outputs: {} }
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "jazu-state-")), dir = join(root, ".cache/cloud/source/cloud/infra")
    mkdirSync(dir, { recursive: true })
    return { root, dir, close() { rmSync(root, { recursive: true, force: true }) } }
}
test("fresh state plans never create buckets or write backend credentials", async () => {
    const f = fixture(), calls: string[] = []
    try {
        const request = (async (_url: unknown, options: RequestInit = {}) => { calls.push(options.method || "GET"); return new Response("", { status: 404 }) }) as typeof fetch
        const info = await inspect_state(f.root, config, env, { plan: true, deployed: false }, request)
        assert.equal(info.mode, "new")
        const backend = await activate_state(info, request)
        assert.deepEqual(calls, ["GET"])
        assert.equal(existsSync(join(f.dir, "jazu_backend.tf.json")), false)
        assert.equal(backend.env.AWS_SECRET_ACCESS_KEY, env.R2_SECRET_ACCESS_KEY)
    } finally { f.close() }
})
test("migration preserves the original state and enables native lockfiles without force", async () => {
    const f = fixture(), calls: string[] = []
    try {
        const original = JSON.stringify(state); writeFileSync(join(f.dir, "terraform.tfstate"), original)
        const request = (async (_url: unknown, options: RequestInit = {}) => { calls.push(options.method || "GET"); return new Response("", { status: options.method === "POST" ? 200 : 404 }) }) as typeof fetch
        const info = await inspect_state(f.root, config, env, { plan: false, deployed: true }, request)
        assert.equal(info.mode, "migrate")
        const backend = await activate_state(info, request)
        assert.equal(backend.migrate, join(f.dir, "terraform.tfstate"))
        assert.equal(readFileSync(backend.migrate!, "utf8"), original)
        const text = readFileSync(join(f.dir, "jazu_backend.tf.json"), "utf8")
        assert.equal(JSON.parse(text).terraform.backend.s3.use_lockfile, true)
        for (const secret of Object.values(env).filter(value => value.startsWith("private"))) assert.equal(text.includes(secret), false)
        assert.deepEqual(calls, ["GET", "POST"])
    } finally { f.close() }
})
test("missing deployed state and conflicting remote lineage or contents fail without writes", async () => {
    const f = fixture()
    try {
        const missing = (async () => new Response("", { status: 404 })) as typeof fetch
        await assert.rejects(inspect_state(f.root, config, env, { plan: false, deployed: true }, missing), /no recoverable/)
        writeFileSync(join(f.dir, "terraform.tfstate"), JSON.stringify(state))
        for (const remote of [{ ...state, lineage: "different" }, { ...state, serial: 1 }, { ...state, resources: [{ changed: true }] }]) {
            const request = (async (url: unknown) => String(url).includes("api.cloudflare") ? new Response("{}") : Response.json(remote)) as typeof fetch
            await assert.rejects(inspect_state(f.root, config, env, { plan: false, deployed: true }, request), /conflict/)
        }
    } finally { f.close() }
})
test("state reads use deterministic signed requests and bounded remote content", async () => {
    const url = new URL("https://example.r2.cloudflarestorage.com/bucket/example/terraform.tfstate")
    const headers = s3_headers(url, "access", "secret", new Date("2026-01-01T00:00:00Z"))
    assert.equal(headers.get("x-amz-date"), "20260101T000000Z")
    assert.match(headers.get("authorization")!, /Credential=access\/20260101\/auto\/s3\/aws4_request/)
    assert.equal(headers.get("authorization")!.includes("secret"), false)
    const f = fixture()
    try {
        const request = (async (url: unknown) => String(url).includes("api.cloudflare") ? new Response("{}") : new Response(new Uint8Array(32 * 1024 * 1024 + 1))) as typeof fetch
        await assert.rejects(inspect_state(f.root, config, env, { plan: true, deployed: true }, request), /32 MiB/)
    } finally { f.close() }
})
