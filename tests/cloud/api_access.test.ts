/* Actual D1 authority and Worker host boundaries, including concurrent single-use ticket redemption. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { build } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { auth_hash } from "../../cloud/api/auth.ts"
import { encode_key } from "../../shared/work/crypto.ts"
import { api_authority } from "../../cloud/gateway/auth.ts"

test("API delegation requires owner CSRF, ignores website cookies and revokes with the main session", { timeout: 30000 }, async () => {
    const bundle = await build({ entryPoints: ["cloud/router/index.ts"], bundle: true, write: false, format: "esm", platform: "browser" })
    const ticket = encode_key(crypto.getRandomValues(new Uint8Array(32))), calls: any[] = []
    const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-11-04", bindings: { DOMAIN: "example.com", API_ORIGIN: "https://api.example.com", PAGES_ORIGIN: "https://pages.example.net", PERSONAL_ORIGIN: "https://origin.example.com", ORIGIN_HMAC_SECRET: "k".repeat(40), GOOGLE_ADMIN_SUB: "owner" }, d1Databases: ["DB"], outboundService: async request => {
        const body = await request.json() as any
        assert.equal(request.headers.get("cookie"), null)
        if (new URL(request.url).pathname.endsWith("/manifest")) return Response.json({ id: "sample", version: 1, access: "owner", routes: [{ method: "GET", path: "/private" }, { method: "POST", path: "/events", transport: "ticket" }, { method: "GET", path: "/events", transport: "sse" }] })
        calls.push(body)
        assert.equal(body.headers["x-jazu-api-session"], undefined)
        return Response.json({ status: body.actor.owner ? 200 : 404, headers: {}, body: { data: body.method === "POST" ? { ticket, expires_at: Date.now() + 30000 } : { owner: body.actor.owner } } })
    } }))
    try {
        const db = await runtime.getD1Database("DB")
        for (const name of readdirSync("cloud/db/migrations").filter(name => name.endsWith(".sql")).sort()) await db.exec(readFileSync(`cloud/db/migrations/${name}`, "utf8").replace(/--[^\n]*/g, "").split(";").map(sql => sql.trim().replace(/\s+/g, " ")).filter(Boolean).join(";\n"))
        const token = encode_key(crypto.getRandomValues(new Uint8Array(32))), hash = await auth_hash(token), now = Date.now()
        await db.prepare("INSERT INTO auth_users VALUES ('owner','owner@example.com','Owner',?)").bind(now).run()
        await db.prepare("INSERT INTO auth_sessions VALUES (?,'owner',?,?)").bind(hash, now, now).run()
        for (const id of ["primary", "backup"]) await db.prepare("INSERT INTO auth_passkeys VALUES (?, 'owner','public',0,'[]','Test',?)").bind(id, now).run()
        await db.prepare("INSERT INTO auth_stepups VALUES (?,?)").bind(hash, now).run()
        const cookie = `__Host-jazu_session=${token}`, csrf = await auth_hash(`csrf\n${token}`)
        const mint = (headers: Record<string, string>) => runtime.dispatchFetch("https://example.com/api/_/apis/access", { method: "POST", headers: { cookie, ...headers } })
        assert.equal((await mint({})).status, 403)
        const issued = await mint({ origin: "https://example.com", "x-jazu-work": "1", "x-jazu-csrf": csrf })
        assert.equal(issued.status, 200)
        const access = (await issued.json() as any).data
        assert.equal(access.origin, "https://api.example.com")
        const stored = await db.prepare("SELECT token_hash, session_hash FROM api_access_sessions").first()
        assert.equal(stored!.token_hash, await auth_hash(access.token)); assert.equal(stored!.session_hash, hash)
        assert(!JSON.stringify(stored).includes(access.token))
        const api = (path: string, options?: Parameters<Miniflare["dispatchFetch"]>[1]) => runtime.dispatchFetch(`https://api.example.com${path}`, options)
        assert.equal((await api("/api/_/session", { headers: { cookie } })).status, 404)
        assert.equal((await api("/api/_/apis/access", { method: "POST", headers: { cookie } })).status, 404)
        assert.equal((await api("/api/sample/v1/private", { headers: { cookie } })).status, 404)
        const headers = { "x-jazu-api-session": access.token, origin: "https://example.com" }
        const allowed = await api("/api/sample/v1/private", { headers })
        assert.equal(allowed.status, 200); assert.equal(allowed.headers.get("access-control-allow-credentials"), null)
        assert.equal(allowed.headers.get("access-control-allow-origin"), "https://example.com")
        assert.equal((await api("/api/sample/v1/private", { headers: { ...headers, origin: "https://evil.example.com" } })).status, 403)
        const stream_ticket = await api("/api/sample/v1/events", { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: "{}" })
        assert.equal(stream_ticket.status, 200)
        const delegated = (await stream_ticket.json() as any).data.ticket
        assert.equal(delegated, `owner.${ticket}`)
        const upgrades = await Promise.all([api(`/api/sample/v1/events?ticket=${delegated}`), api(`/api/sample/v1/events?ticket=${delegated}`)])
        assert.deepEqual(upgrades.map(response => response.status).sort(), [200, 404])
        await db.prepare("DELETE FROM auth_sessions WHERE token_hash = ?").bind(hash).run()
        assert.equal((await api("/api/sample/v1/private", { headers })).status, 403)
        assert.equal((await db.prepare("SELECT count(*) AS count FROM api_access_sessions").first())!.count, 0)
        assert(calls.every(call => !JSON.stringify(call).includes(access.token) && !JSON.stringify(call).includes(token)))
    } finally { await runtime.dispose() }
})

test("public and service-token stream tickets do not query the owner authority database", async () => {
    const env: any = { DB: { prepare() { throw Error("Public tickets must stay on the node") } } }
    assert.equal(await api_authority(new Request(`https://api.example.com/api/sample/v1/events?ticket=${"p".repeat(43)}`), env), null)
})
