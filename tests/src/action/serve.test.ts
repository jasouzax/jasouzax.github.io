/* Real local cloud, persistent D1, TLS and system-Tor boundaries use isolated synthetic state. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createServer } from "node:http"
import { request } from "node:https"
import { once } from "node:events"
import { resolve_config } from "../../../shared/config.ts"
import { cloud_serve } from "../../../src/action/serve/cloud.ts"
import { sql_statements } from "../../../src/action/serve/migrations.ts"
import { serve_tls } from "../../../src/action/serve/tls.ts"
import { tls_proxy, api_proxy } from "../../../src/action/serve/proxy.ts"
import { tor_configuration, serve_tor } from "../../../src/action/serve/tor.ts"
import { local_request, local_host } from "../../../cloud/router/local.ts"
import { execFileSync } from "node:child_process"
import { hash_token } from "../../../src/server/config/repositories.ts"

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "jazu-serve-")), out = join(root, "dist")
    mkdirSync(out); writeFileSync(join(out, "index.html"), "Local asset")
    return { root, out, close() { rmSync(root, { recursive: true, force: true }) } }
}
test("migration lexer preserves literals and trigger bodies and rejects incomplete input", () => {
    const statements = sql_statements("-- ignored;\nCREATE TABLE t (v TEXT); INSERT INTO t VALUES ('a;''b'); /* ; */ CREATE TRIGGER tr AFTER INSERT ON t BEGIN UPDATE t SET v = CASE WHEN v = 'x' THEN 'y;' ELSE v END; END;")
    assert.equal(statements.length, 3); assert.match(statements[1], /a;''b/); assert.match(statements[2], /END; END$/)
    assert.throws(() => sql_statements("SELECT 'open"), /Incomplete/)
})
test("local cloud serves assets and API, applies actual migrations and persists resources across restart", { timeout: 60000 }, async () => {
    const f = fixture(), config = resolve_config({ base_url: "https://example.com" })
    let server: Awaited<ReturnType<typeof cloud_serve>> | undefined
    try {
        server = await cloud_serve(f.root, f.out, config, "127.0.0.1", 0)
        assert.equal(await (await fetch(server.url)).text(), "Local asset")
        const health = await fetch(new URL("/api/_/health", server.url)); assert.equal(health.status, 200); assert.equal((await health.json()).status, "ok")
        const db = await server.miniflare.getD1Database("DB")
        const migrations = await db.prepare("SELECT COUNT(*) AS n FROM d1_migrations").first<{ n: number }>()
        assert.equal(migrations!.n, readdirSync(new URL("../../../cloud/db/migrations", import.meta.url)).filter(name => name.endsWith(".sql")).length)
        assert(migrations!.n > 0)
        await db.prepare("CREATE TABLE fixture (value TEXT)").run(); await db.prepare("INSERT INTO fixture VALUES ('persisted')").run()
        await (await server.miniflare.getKVNamespace("REGISTRY") as unknown as { put(k: string, v: string): Promise<void>, get(k: string): Promise<string | null> }).put("fixture", "kv")
        await (await server.miniflare.getR2Bucket("ASSETS") as unknown as { put(k: string, v: string): Promise<unknown>, get(k: string): Promise<{ text(): Promise<string> } | null> }).put("fixture", "r2")
        await server.close(); server = undefined
        server = await cloud_serve(f.root, f.out, config, "127.0.0.1", 0)
        assert.deepEqual(await (await server.miniflare.getD1Database("DB")).prepare("SELECT COUNT(*) AS n FROM d1_migrations").first(), migrations)
        assert.equal((await (await server.miniflare.getD1Database("DB")).prepare("SELECT value FROM fixture").first<any>()).value, "persisted")
        assert.equal(await (await server.miniflare.getKVNamespace("REGISTRY") as unknown as { put(k: string, v: string): Promise<void>, get(k: string): Promise<string | null> }).get("fixture"), "kv")
        assert.equal(await (await (await server.miniflare.getR2Bucket("ASSETS") as unknown as { put(k: string, v: string): Promise<unknown>, get(k: string): Promise<{ text(): Promise<string> } | null> }).get("fixture"))!.text(), "r2")
    } finally { await server?.close(); f.close() }
})
test("local host login requires HTTPS and same-origin intent, persists identity and revokes owner authority", { timeout: 60000 }, async () => {
    const f = fixture(), config = resolve_config({ base_url: "https://example.com" })
    const identity = { subject: "host:1001", username: "local-owner", email: "local-owner@localhost", name: "Local owner" }
    let calls = 0
    mkdirSync(join(f.out, "desk"))
    const html = '<!doctype html><html><body><header id="head">Account</header><main id="main-content"><article class="desk">PRIVATE DESKTOP</article></main><footer class="site_foot">Footer</footer></body></html>'
    writeFileSync(join(f.out, "desk/index.html"), html)
    writeFileSync(join(f.out, "desk/index.json"), '{"desk":"PRIVATE DESKTOP"}')
    const server = await cloud_serve(f.root, f.out, config, "127.0.0.1", 0, { identity, login_required: true, verify_password: async (username, password) => { calls++; return username === identity.username && password === "synthetic-password" } })
    const dispatch = (path: string, init?: RequestInit) => server.miniflare.dispatchFetch(`https://localhost${path}`, init as any)
    const headers = { origin: "https://localhost", "content-type": "application/json", "x-jazu-work": "1" }
    const body = JSON.stringify({ username: identity.username, password: "synthetic-password", remember: false })
    try {
        const discovery = await (await dispatch("/api/_/session")).json() as any
        assert.equal(discovery.host_login, true); assert.equal(discovery.google_enabled, false); assert.equal(discovery.user, null)
        assert.equal(discovery.host_login_required, true)
        const locked = await dispatch("/desk")
        const locked_html = await locked.text()
        assert.match(locked_html, /data-host-login-gate/); assert(!locked_html.includes("PRIVATE DESKTOP")); assert(!locked_html.includes("<footer"))
        assert.equal(locked.headers.get("cache-control"), "no-store")
        assert.equal((await dispatch("/desk/index.json")).status, 401)
        assert.equal((await dispatch("/api/_/auth/google/start")).status, 404)
        assert.equal((await dispatch("/api/_/auth/host", { method: "POST", headers: { ...headers, origin: "https://attacker.example" }, body })).status, 403)
        assert.equal((await server.miniflare.dispatchFetch("http://localhost/api/_/auth/host", { method: "POST", headers, body })).status, 403)
        assert.equal(calls, 0)
        const login = await dispatch("/api/_/auth/host", { method: "POST", headers, body })
        assert.equal(login.status, 200, await login.clone().text())
        const raw_cookie = login.headers.get("set-cookie")!
        assert.match(raw_cookie, /HttpOnly; Secure; SameSite=Lax/); assert(!raw_cookie.includes("Max-Age"))
        const cookie = raw_cookie.split(";")[0]
        assert.equal(await (await dispatch("/desk", { headers: { cookie } })).text(), html)
        assert.equal((await dispatch("/desk/index.json", { headers: { cookie } })).status, 200)
        const session_response = await dispatch("/api/_/session", { headers: { cookie } })
        const session = await session_response.json() as any
        assert.deepEqual(session.user, { email: identity.email, name: identity.name, role: "owner" })
        assert(!session_response.headers.get("set-cookie"), "discovery must retain the chosen session cookie lifetime")
        assert.equal((await dispatch("/api/_/auth/account/delete", { method: "POST", headers: { ...headers, cookie }, body: "{}" })).status, 404)
        const logout = await dispatch("/api/_/auth/logout", { method: "POST", headers: { ...headers, cookie, "x-jazu-csrf": session.csrf } })
        assert.equal(logout.status, 200)
        assert.equal((await (await dispatch("/api/_/session", { headers: { cookie } })).json() as any).user, null)
        assert(!(await (await dispatch("/desk", { headers: { cookie } })).text()).includes("PRIVATE DESKTOP"))
        const remembered = await dispatch("/api/_/auth/host", { method: "POST", headers, body: JSON.stringify({ username: identity.username, password: "synthetic-password", remember: true }) })
        assert.match(remembered.headers.get("set-cookie")!, /Max-Age=2592000/)
        assert.equal(calls, 2)
    } finally { await server.close(); f.close() }
})

test("local cloud owns offline files and a durable child-process API supervisor", { timeout: 60000 }, async () => {
    const f = fixture(), config = resolve_config({ base_url: "https://example.com" })
    const identity = { subject: "host:1001", username: "local-owner", email: "local-owner@localhost", name: "Local owner" }
    const options = { identity, verify_password: async () => true }
    let server: Awaited<ReturnType<typeof cloud_serve>> | undefined
    let socket: any
    const source = join(f.root, "local.auto.js")
    writeFileSync(source, "const api = new API({ id: 'local-test', version: 1, access: 'public' }); api.get('/', () => { const count = api.store.get('count') || 0; api.store.set('count', count + 1); return { count: count + 1, pid: process.pid } });api.get('/owner',context=>context.actor.owner);")
    try {
        server = await cloud_serve(f.root, f.out, config, "127.0.0.1", 0, options)
        const dispatch = (path: string, init?: RequestInit) => server!.miniflare.dispatchFetch(`https://localhost:${server!.url.port}${path}`, init as any)
        const site_origin = `https://localhost:${server.url.port}`
        const intent = { origin: site_origin, "content-type": "application/json", "x-jazu-work": "1" }
        const login = await dispatch("/api/_/auth/host", { method: "POST", headers: intent, body: JSON.stringify({ username: identity.username, password: "synthetic" }) })
        const cookie = login.headers.get("set-cookie")!.split(";")[0]
        const session = await (await dispatch("/api/_/session", { headers: { cookie } })).json() as any
        const headers = { ...intent, cookie, "x-jazu-csrf": session.csrf }
        assert.equal((await dispatch("/api/_/apis")).status, 404)
        const deployed = await dispatch("/api/_/apis/deploy", { method: "POST", headers, body: JSON.stringify({ source }) })
        assert.equal(deployed.status, 200, await deployed.clone().text())
        assert.equal((await dispatch("/api/local-test/v1/", { redirect: "manual" })).status, 307)
        const first = await (await fetch(new URL("/api/local-test/v1/", server.api_url))).json() as any
        assert.equal(first.data.count, 1); assert.notEqual(first.data.pid, process.pid)
        assert.equal((await fetch(new URL("/api/_/session", server.api_url), { headers: { cookie } })).status, 404)
        const access = await (await dispatch("/api/_/apis/access", { method: "POST", headers })).json() as any
        const owner_call = () => server!.miniflare.dispatchFetch(`${access.data.origin}/api/local-test/v1/owner`, { headers: { origin: site_origin, "x-jazu-api-session": access.data.token } })
        assert.equal((await (await owner_call()).json() as any).data, true)
        const upgrade = await dispatch("/api/_/server/ws", { headers: { cookie, origin: site_origin, upgrade: "websocket" } })
        assert.equal(upgrade.status, 101)
        socket = upgrade.webSocket!; socket.accept()
        const file = join(f.root, "fixture.txt"); writeFileSync(file, "Offline file")
        const message = new Promise<any>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error("Local file channel timed out")), 5000)
            socket.addEventListener("message", (event: MessageEvent) => { const value = JSON.parse(String(event.data)); if (value.t === "fs_ok" && value.id === 1) { clearTimeout(timer); resolve(value) } })
        })
        socket.send(JSON.stringify({ t: "fs", id: 1, op: "read", path: file.replace(/\\/g, "/"), offset: 0, length: 100 }))
        assert.equal(Buffer.from((await message).result.data, "base64").toString(), "Offline file")
        const closed = new Promise<number>(resolve => socket.addEventListener("close", (event: CloseEvent) => resolve(event.code)))
        assert.equal((await dispatch("/api/_/auth/logout", { method: "POST", headers })).status, 200)
        assert.equal((await owner_call()).status, 403)
        assert.equal(await closed, 1008, "logout closes native filesystem and terminal access")
        socket = undefined
        await server.close(); server = undefined
        server = await cloud_serve(f.root, f.out, config, "127.0.0.1", 0, options)
        const restored = await (await fetch(new URL("/api/local-test/v1/", server.api_url))).json() as any
        assert.equal(restored.data.count, 2)
    } finally { socket?.close(); await server?.close(); f.close() }
})

test("local repositories keep private history and smart HTTP behind local owner sessions or configured tokens", { timeout: 60000 }, async () => {
    const f = fixture(), seed = join(f.root, "seed"), state = join(f.root, ".server/serve"), repository = join(state, "repos/private-test.git")
    mkdirSync(seed); mkdirSync(join(state, "repos"), { recursive: true })
    const git = (args: string[], cwd = seed) => execFileSync("git", args, { cwd, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    git(["init", "-b", "staging"]); writeFileSync(join(seed, "private.txt"), "Confidential local fixture")
    git(["add", "."]); git(["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "feat(fixture): add confidential content"])
    git(["clone", "--bare", seed, repository])
    const token = "synthetic-local-repository-token"
    writeFileSync(join(state, "server.json"), JSON.stringify({ repos_dir: join(state, "repos"), state_dir: join(state, "pipeline"), site: { project: "private-test", dir: seed, branch: "staging" }, projects: { "private-test": { path: repository, visibility: "private", active: false } }, collaborators: { reader: { role: "read", token_hash: hash_token(token) } } }))
    const identity = { subject: "host:1001", username: "local-owner", email: "local-owner@localhost", name: "Local owner" }
    let server: Awaited<ReturnType<typeof cloud_serve>> | undefined
    try {
        server = await cloud_serve(f.root, f.out, resolve_config({ base_url: "https://example.com" }), "127.0.0.1", 0, { identity, verify_password: async () => true })
        const dispatch = (path: string, init?: RequestInit) => server!.miniflare.dispatchFetch(`https://localhost${path}`, init as any)
        const base = "/api/_/repo/private-test"
        assert.equal((await dispatch(`${base}/_/log?ref=staging`)).status, 404)
        assert.equal((await dispatch(`${base}/info/refs?service=git-upload-pack`)).status, 401)
        assert.equal((await dispatch(`${base}/info/refs?service=git-upload-pack`, { headers: { authorization: `Basic ${Buffer.from(`reader:${token}`).toString("base64")}` } })).status, 200)
        const login = await dispatch("/api/_/auth/host", { method: "POST", headers: { origin: "https://localhost", "content-type": "application/json", "x-jazu-work": "1" }, body: JSON.stringify({ username: identity.username, password: "synthetic" }) })
        const cookie = login.headers.get("set-cookie")!.split(";")[0]
        const history = await dispatch(`${base}/_/log?ref=staging`, { headers: { cookie } })
        assert.equal(history.status, 200); assert.equal((await history.json() as any).commits.length, 1)
        const blob = await dispatch(`${base}/_/blob?ref=staging&path=private.txt`, { headers: { cookie } })
        assert.equal(await blob.text(), "Confidential local fixture")
        const discovery = await dispatch(`${base}/info/refs?service=git-upload-pack`, { headers: { cookie } })
        assert.equal(discovery.status, 200); assert.match(discovery.headers.get("content-type")!, /git-upload-pack-advertisement/)
        assert.equal((await dispatch(`${base}/git-receive-pack`, { method: "POST", headers: { cookie }, body: "synthetic" })).status, 403)
        assert(!readFileSync(join(state, "server.json"), "utf8").includes("jazu-local-owner"), "ephemeral owner access must not alter configured tokens")
    } finally { await server?.close(); f.close() }
})

test("TLS reuses a matched certificate, proxies bodies and reconstructs only authenticated local HTTPS origins", { timeout: 10000 }, async () => {
    const f = fixture(), tls = await serve_tls(f.root, "127.0.0.1")
    const backend = createServer(async (incoming, response) => {
        let body = ""; for await (const part of incoming) body += part
        response.end(JSON.stringify({ method: incoming.method, body, token: incoming.headers["x-jazu-local-token"], proto: incoming.headers["x-forwarded-proto"], api: incoming.headers["x-jazu-local-api-port"], site: incoming.headers["x-jazu-local-site-port"] }))
    })
    backend.on("upgrade", (_incoming, socket, head) => { socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"); if (head.length) socket.write(head); socket.on("data", bytes => socket.write(bytes)); socket.on("end", () => socket.end()) })
    backend.listen(0, "127.0.0.1"); await once(backend, "listening")
    const proxy = await tls_proxy(new URL(`http://127.0.0.1:${(backend.address() as any).port}`), "127.0.0.1", 0, tls, "synthetic-proxy")
    const api = await api_proxy(new URL(`http://127.0.0.1:${(backend.address() as any).port}`), "127.0.0.1", tls, "synthetic-proxy", () => ({ site: proxy.url.port, api: api.url.port }))
    try {
        assert.equal((await serve_tls(f.root, "127.0.0.1")).fingerprint, tls.fingerprint)
        const get = (path: string, endpoint = proxy.url) => new Promise<{ status: number, text: string }>((resolve, reject) => {
            const req = request(endpoint, { ca: tls.cert, method: "POST", path, headers: { "x-jazu-local-api-port": "1", "x-jazu-local-site-port": "2" } }, response => { let text = ""; response.on("data", part => text += part); response.on("end", () => resolve({ status: response.statusCode!, text })) }); req.on("error", reject); req.end("payload")
        })
        assert.deepEqual(JSON.parse((await get("/echo")).text), { method: "POST", body: "payload", token: "synthetic-proxy", proto: "https", api: "", site: "" })
        const api_reply = JSON.parse((await get("/api/sample/v1/echo", api.url)).text)
        assert.equal(api_reply.api, api.url.port); assert.equal(api_reply.site, proxy.url.port)
        assert.equal((await get("/api/_/session", api.url)).status, 404)
        assert.equal((await get("http://example.com/")).status, 400)
        await new Promise<void>((resolve, reject) => {
            const upgrade = request(proxy.url, { ca: tls.cert, headers: { Connection: "Upgrade", Upgrade: "websocket" } })
            upgrade.on("upgrade", (_response, socket) => { socket.once("data", bytes => { try { assert.equal(bytes.toString(), "upgrade-payload"); socket.destroy(); resolve() } catch (error) { reject(error) } }); socket.write("upgrade-payload") })
            upgrade.on("error", reject); upgrade.end()
        })
        const raw = new Request("http://localhost/test", { method: "POST", body: "payload", headers: { "x-jazu-local-token": "synthetic-proxy", "x-forwarded-proto": "https" } })
        assert.equal(local_request(raw, "wrong").url, raw.url)
        const rewritten = local_request(raw, "synthetic-proxy"); assert.equal(rewritten.url, "https://localhost/test"); assert.equal(rewritten.headers.has("x-jazu-local-token"), false); assert.equal(await rewritten.text(), "payload")
        assert(local_host("127.0.0.1", '["127.0.0.1"]')); assert(!local_host("evil.example", '["127.0.0.1"]')); assert(!local_host("localhost"))
        await assert.rejects(serve_tls(f.root, "localhost", "custom.crt"), /both/)
    } finally { await api.close(); await proxy.close(); await new Promise<void>(resolve => backend.close(() => resolve())); f.close() }
})
test("Tor uses existing key directories and fails promptly when the system binary is absent", { timeout: 10000 }, async () => {
    const f = fixture(), onion = `${"a".repeat(56)}.onion`, directory = join(f.root, onion), old = process.env.TOR_BIN
    try {
        mkdirSync(directory); writeFileSync(join(directory, "hostname"), onion); writeFileSync(join(directory, "hs_ed25519_secret_key"), "synthetic-not-a-real-key")
        const config = tor_configuration(f.root, onion, new URL("http://127.0.0.1:1234"))
        assert.match(config, /HiddenServicePort 80 127.0.0.1:1234/); assert(!config.includes("synthetic-not-a-real-key"))
        assert.match(tor_configuration(f.root, onion, new URL("http://127.0.0.1:1234"), new URL("http://127.0.0.1:4321")), /HiddenServicePort 4321 127.0.0.1:4321/)
        assert.throws(() => tor_configuration(f.root, onion, new URL("http://example.com:1234")), /local/)
        process.env.TOR_BIN = join(f.root, "missing-tor")
        await assert.rejects(serve_tor(f.root, onion, new URL("http://127.0.0.1:1234")), /package manager or set TOR_BIN/)
        assert.equal(readFileSync(join(directory, "hs_ed25519_secret_key"), "utf8"), "synthetic-not-a-real-key")
    } finally { if (old === undefined) delete process.env.TOR_BIN; else process.env.TOR_BIN = old; f.close() }
})
