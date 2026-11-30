import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { persist_cloud_outputs } from "../../../../src/action/cloud/outputs.ts"

test("cloud output persists allowlisted generated credentials without replacing existing values", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-cloud-output-")), file = join(root, ".env"), env: NodeJS.ProcessEnv = {}
    writeFileSync(file, 'ACCESS_CLIENT_SECRET="original-secret"\n')
    try {
        const outputs = { assets_bucket: { value: "fixture-assets" }, access_client_id: { value: "fixture-id" }, access_client_secret: { value: "new-secret" }, access_token_managed: { value: true }, node_tunnel_tokens: { value: { "home-node": "fixture-tunnel-token" } }, unexpected: { value: "never-persist-this" } }
        persist_cloud_outputs(root, outputs, env)
        const text = readFileSync(file, "utf8")
        assert.equal(env.ACCESS_CLIENT_SECRET, "original-secret"); assert.equal(env.SERVER_TUNNEL_TOKEN_HOME_NODE, "fixture-tunnel-token")
        assert.equal(env.ACCESS_TOKEN_MANAGED, "true"); assert.equal(env.JAZU_ASSETS_BUCKET, "fixture-assets")
        assert(!text.includes("new-secret") && !text.includes("never-persist-this"))
        persist_cloud_outputs(root, outputs, env); assert.equal(readFileSync(file, "utf8"), text)
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("invalid or incomplete output fails before writing any private configuration", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-cloud-output-")), env: NodeJS.ProcessEnv = {}
    try {
        assert.throws(() => persist_cloud_outputs(root, { access_client_id: { value: "id" } }, env), /incomplete/)
        assert.throws(() => persist_cloud_outputs(root, { assets_bucket: { value: "valid" }, node_tunnel_tokens: { value: { home: "invalid\ntoken" } } }, env), /Invalid generated/)
        assert(!existsSync(join(root, ".env"))); assert.deepEqual(env, {})
    } finally { rmSync(root, { recursive: true, force: true }) }
})
