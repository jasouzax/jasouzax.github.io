/* Preflight must fail before changing configuration and preserve persistent key material. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createECDH } from "node:crypto"
import { cloud_preflight, persist_generated } from "../../../../src/action/cloud/preflight.ts"
import { write_permissions } from "../../../../src/action/cloud/permissions.ts"
import { cloud_command } from "../../../../src/action/cloud.ts"
import type { site_config } from "../../../../shared/config.ts"

const token_id = "c".repeat(32)
const token_details = { policies: [{ effect: "allow", resources: { "com.cloudflare.api.account.*": "*" }, permission_groups: write_permissions.flatMap(permission => permission.alternatives[0].map(id => ({ id }))) }] }

test("online preflight cannot silently become offline deployment preparation", async () => {
    await assert.rejects(cloud_command("unused", { preflight: true, dry_run: true }), /Choose --preflight/)
})

test("cloud preflight discovers one account, checks services and preserves generated secrets", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-preflight-")), id = "a".repeat(32), zone = "b".repeat(32)
    const config = { base_url: "https://example.com", owner: { email: "owner@example.com" } } as site_config
    const env = { CLOUDFLARE_API_TOKEN: "synthetic", ORIGIN_HMAC_SECRET: "h".repeat(32), GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" } as NodeJS.ProcessEnv
    const request = (async (url: string) => Response.json({ success: true, result: url.endsWith("/tokens/verify") ? { id: token_id, status: "active" } : url.endsWith(`/tokens/${token_id}`) ? token_details : url.includes("/accounts?") ? [{ id }] : url.includes("/zones?") ? [{ id: zone, name: "example.com" }] : [] })) as typeof fetch
    try {
        await assert.rejects(cloud_preflight(root, config, {}, request), /missing/)
        await cloud_preflight(root, config, env, request)
        const before = readFileSync(join(root, ".env"), "utf8")
        assert.equal(env.CLOUDFLARE_ACCOUNT_ID, id)
        assert.equal(env.TF_VAR_zone_id, zone)
        assert.equal(Buffer.from(env.VAPID_PUBLIC_KEY!, "base64url").length, 65)
        await cloud_preflight(root, config, env, request)
        assert.equal(readFileSync(join(root, ".env"), "utf8"), before)
        await assert.rejects(cloud_preflight(root, config, { ...env, CLOUDFLARE_ACCOUNT_ID: "c".repeat(32) }, request), /accessible/)
        const denied = (async () => new Response("denied", { status: 403 })) as typeof fetch
        await assert.rejects(cloud_preflight(root, config, env, denied), /denied/)
        writeFileSync(join(root, ".env"), 'AUTH_JWT_SECRET="original"\n')
        const isolated: NodeJS.ProcessEnv = {}
        persist_generated(root, { AUTH_JWT_SECRET: "replacement" }, isolated)
        assert.equal(isolated.AUTH_JWT_SECRET, "original")
        assert(!readFileSync(join(root, ".env"), "utf8").includes("replacement"))
    } finally { rmSync(root, { recursive: true, force: true }) }
})

function fixture(t: { after: (cleanup: () => void) => void }) {
    const root = mkdtempSync(join(tmpdir(), "jazu-preflight-")), id = "a".repeat(32), zone = "b".repeat(32)
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const config = { base_url: "https://example.com", owner: { email: "owner@example.com" }, deploy: { worker_name: "synthetic-worker" } } as site_config
    const env: NodeJS.ProcessEnv = { CLOUDFLARE_API_TOKEN: "synthetic", ORIGIN_HMAC_SECRET: "h".repeat(32), GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret" }
    const request = (async (url: string) => Response.json({ success: true, result: url.endsWith("/tokens/verify") ? { id: token_id, status: "active" } : url.endsWith(`/tokens/${token_id}`) ? token_details : url.includes("/accounts?") ? [{ id }] : url.includes("/zones?") ? [{ id: zone }] : url.endsWith("/settings") ? { bindings: [{ name: "AUTH_JWT_SECRET", type: "secret_text" }, { name: "VAPID_PRIVATE_KEY", type: "secret_text" }] } : [] })) as typeof fetch
    return { root, config, env, request }
}

test("read-only preflight preserves the restored file and environment, including missing local signing keys", async t => {
    const { root, config, env, request } = fixture(t)
    const source = '# restored file\r\nCLOUDFLARE_API_TOKEN="synthetic"\r\n'
    writeFileSync(join(root, ".env"), source)
    const before = { ...env }
    await cloud_preflight(root, config, env, request, { persist: false })
    assert.equal(readFileSync(join(root, ".env"), "utf8"), source)
    assert.deepEqual(env, before)
    assert(!existsSync(join(root, ".env.generated.tmp")))
})

test("configuration generation cannot replace keys already bound on the deployed Worker", async t => {
    const { root, config, env, request } = fixture(t)
    await assert.rejects(cloud_preflight(root, config, env, request), /existing Worker has AUTH_JWT_SECRET, VAPID_PRIVATE_KEY/)
    assert(!existsSync(join(root, ".env")))
    assert.equal(env.AUTH_JWT_SECRET, undefined)
    assert.equal(env.VAPID_PRIVATE_KEY, undefined)
})

test("only a missing Worker permits fresh keys; inaccessible Worker settings fail closed", async t => {
    const { root, config, env, request } = fixture(t)
    const settings_response = (status: number) => (async (url: string, init?: RequestInit) => url.endsWith("/settings") ? new Response(null, { status }) : request(url, init)) as typeof fetch
    await assert.rejects(cloud_preflight(root, config, env, settings_response(403)), /existing Worker signing keys denied/)
    assert(!existsSync(join(root, ".env")))
    await cloud_preflight(root, config, env, settings_response(404))
    assert(env.AUTH_JWT_SECRET && env.VAPID_PRIVATE_KEY)
})

test("user-owned tokens fall back to user verification; inactive tokens do not change configuration", async t => {
    const { root, config, env, request } = fixture(t)
    const calls: string[] = []
    let status = "disabled"
    const user_token = (async (url: string, init?: RequestInit) => {
        calls.push(url)
        if (url.includes("/accounts/") && url.endsWith("/tokens/verify")) return new Response(null, { status: 401 })
        if (url.endsWith("/user/tokens/verify")) return Response.json({ success: true, result: { id: token_id, status } })
        return request(url, init)
    }) as typeof fetch
    await assert.rejects(cloud_preflight(root, config, env, user_token, { persist: false }), /not active/)
    assert(!existsSync(join(root, ".env")))
    status = "active"
    await cloud_preflight(root, config, env, user_token, { persist: false })
    assert(calls.some(url => url.endsWith("/user/tokens/verify")))
    assert(!existsSync(join(root, ".env")))
})

test("Terraform signing-key aliases are reused without generating new material", async t => {
    const { root, config, env, request } = fixture(t)
    const pair = createECDH("prime256v1"); pair.setPrivateKey(Buffer.alloc(32, 1))
    env.TF_VAR_auth_jwt_secret = "j".repeat(32)
    env.TF_VAR_vapid_public_key = pair.getPublicKey().toString("base64url")
    env.TF_VAR_vapid_private_key = pair.getPrivateKey().toString("base64url")
    await cloud_preflight(root, config, env, request)
    assert.equal(env.AUTH_JWT_SECRET, env.TF_VAR_auth_jwt_secret)
    assert.equal(env.VAPID_PUBLIC_KEY, env.TF_VAR_vapid_public_key)
    assert.equal(env.VAPID_PRIVATE_KEY, env.TF_VAR_vapid_private_key)
})

test("local input failures are reported together before network or configuration writes", async t => {
    const { root, config, env } = fixture(t)
    config.owner.email = "invalid-owner"
    env.ORIGIN_HMAC_SECRET = "sensitive-short-secret"
    env.GOOGLE_CLIENT_SECRET = ""
    env.CLOUDFLARE_ACCOUNT_ID = "invalid-account"
    env.CLOUDFLARE_ZONE_ID = "invalid-zone"
    env.AUTH_JWT_SECRET = "sensitive-jwt"
    env.VAPID_PRIVATE_KEY = "sensitive-private"
    env.ACCESS_CLIENT_ID = "sensitive-access-id"
    env.VAPID_SUBJECT = "javascript:alert(1)"
    const before = { ...env }
    const request = (async () => { assert.fail("Invalid inputs must not reach a provider") }) as typeof fetch
    await assert.rejects(cloud_preflight(root, config, env, request), error => {
        const message = String(error)
        for (const name of ["owner.email", "ORIGIN_HMAC_SECRET", "GOOGLE_CLIENT_SECRET", "CLOUDFLARE_ACCOUNT_ID", "CLOUDFLARE_ZONE_ID", "AUTH_JWT_SECRET", "VAPID key pair", "Access service-token pair", "VAPID_SUBJECT"]) assert(message.includes(name), name)
        assert(!message.includes("sensitive-") && !message.includes("invalid-owner") && !message.includes("invalid-account"))
        return true
    })
    assert.deepEqual(env, before)
    assert(!existsSync(join(root, ".env")))
})

test("mismatched VAPID keys fail without rotating either half", async t => {
    const { root, config, env, request } = fixture(t)
    const pair = createECDH("prime256v1"); pair.setPrivateKey(Buffer.alloc(32, 1))
    env.VAPID_PUBLIC_KEY = pair.getPublicKey().toString("base64url")
    env.VAPID_PRIVATE_KEY = Buffer.alloc(32, 2).toString("base64url")
    const before = { ...env }
    await assert.rejects(cloud_preflight(root, config, env, request), /matching P-256/)
    assert.deepEqual(env, before)
    assert(!existsSync(join(root, ".env")))
})

test("independent provider service denials are aggregated and leave configuration unchanged", async t => {
    const { root, config, env, request } = fixture(t)
    const denied = (async (url: string, init?: RequestInit) => /\/pages\/projects|\/storage\/kv\//.test(url) ? new Response(null, { status: 403 }) : request(url, init)) as typeof fetch
    const before = { ...env }
    await assert.rejects(cloud_preflight(root, config, env, denied), error => {
        assert.match(String(error), /Pages denied \(403\)/)
        assert.match(String(error), /KV denied \(403\)/)
        return true
    })
    assert.deepEqual(env, before)
    assert(!existsSync(join(root, ".env")))
})

test("Terraform account/zone aliases participate in discovery and matching", async t => {
    const { root, config, env, request } = fixture(t)
    env.TF_VAR_account_id = "a".repeat(32)
    env.TF_VAR_zone_id = "b".repeat(32)
    await cloud_preflight(root, config, env, request, { persist: false })
    env.TF_VAR_zone_id = "c".repeat(32)
    await assert.rejects(cloud_preflight(root, config, env, request, { persist: false }), /configured zone does not match/)
    assert(!existsSync(join(root, ".env")))
})

test("generated configuration validates before appending and never copies existing secrets into a temporary file", t => {
    const { root } = fixture(t)
    const source = 'AUTH_JWT_SECRET="original"\n'
    writeFileSync(join(root, ".env"), source)
    const env: NodeJS.ProcessEnv = {}
    assert.throws(() => persist_generated(root, { AUTH_JWT_SECRET: "ignored", INVALID: "line\nbreak" }, env), /Invalid generated/)
    assert.deepEqual(env, {})
    assert(!existsSync(join(root, ".env.generated.tmp")))
    writeFileSync(join(root, ".env.generated.lock"), "another writer")
    assert.throws(() => persist_generated(root, { AUTH_JWT_SECRET: "ignored", NEW_VALUE: "new" }, env), /EEXIST/)
    assert.deepEqual(env, {})
    assert.equal(readFileSync(join(root, ".env"), "utf8"), source)
})

test("read-only service access cannot pass write preflight or generate replacement secrets", async t => {
    const { root, config, env, request } = fixture(t)
    delete env.ORIGIN_HMAC_SECRET
    const before = { ...env }
    const readonly = (async (url: string, init?: RequestInit) => url.endsWith(`/tokens/${token_id}`) ? Response.json({ success: true, result: { policies: [] } }) : request(url, init)) as typeof fetch
    await assert.rejects(cloud_preflight(root, config, env, readonly), error => {
        for (const label of ["Pages Write", "D1 Write", "Workers Scripts Write", "Workers Routes Write", "Cloudflare Tunnel Write"]) assert(String(error).includes(label))
        return true
    })
    assert.deepEqual(env, before); assert(!existsSync(join(root, ".env")))
})

test("a clean account generates origin, agent and recovery keys only after preflight succeeds", async t => {
    const { root, config, env, request } = fixture(t)
    delete env.ORIGIN_HMAC_SECRET
    const clean = (async (url: string, init?: RequestInit) => url.endsWith("/settings") ? new Response(null, { status: 404 }) : request(url, init)) as typeof fetch
    await cloud_preflight(root, config, env, clean, { persist: false })
    assert.equal(env.ORIGIN_HMAC_SECRET, undefined); assert(!existsSync(join(root, ".env")))
    await cloud_preflight(root, config, env, clean)
    for (const name of ["ORIGIN_HMAC_SECRET", "SERVER_AGENT_SECRET", "WORK_FALLBACK_KEY"]) assert.equal(Buffer.from(env[name]!, "base64url").length, 32)
})
