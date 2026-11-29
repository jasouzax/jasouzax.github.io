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
import { tls_proxy } from "../../../src/action/serve/proxy.ts"
import { tor_configuration, serve_tor } from "../../../src/action/serve/tor.ts"
import { local_request, local_host } from "../../../cloud/router/local.ts"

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
test("TLS reuses a matched certificate, proxies bodies and reconstructs only authenticated local HTTPS origins", { timeout: 10000 }, async () => {
    const f = fixture(), tls = await serve_tls(f.root, "127.0.0.1")
    const backend = createServer(async (incoming, response) => {
        let body = ""; for await (const part of incoming) body += part
        response.end(JSON.stringify({ method: incoming.method, body, token: incoming.headers["x-jazu-local-token"], proto: incoming.headers["x-forwarded-proto"] }))
    })
    backend.on("upgrade", (_incoming, socket, head) => { socket.write("HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n"); if (head.length) socket.write(head); socket.on("data", bytes => socket.write(bytes)); socket.on("end", () => socket.end()) })
    backend.listen(0, "127.0.0.1"); await once(backend, "listening")
    const proxy = await tls_proxy(new URL(`http://127.0.0.1:${(backend.address() as any).port}`), "127.0.0.1", 0, tls, "synthetic-proxy")
    try {
        assert.equal((await serve_tls(f.root, "127.0.0.1")).fingerprint, tls.fingerprint)
        const get = (path: string) => new Promise<{ status: number, text: string }>((resolve, reject) => {
            const req = request(proxy.url, { ca: tls.cert, method: "POST", path }, response => { let text = ""; response.on("data", part => text += part); response.on("end", () => resolve({ status: response.statusCode!, text })) }); req.on("error", reject); req.end("payload")
        })
        assert.deepEqual(JSON.parse((await get("/echo")).text), { method: "POST", body: "payload", token: "synthetic-proxy", proto: "https" })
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
    } finally { await proxy.close(); await new Promise<void>(resolve => backend.close(() => resolve())); f.close() }
})
test("Tor uses existing key directories and fails promptly when the system binary is absent", { timeout: 10000 }, async () => {
    const f = fixture(), onion = `${"a".repeat(56)}.onion`, directory = join(f.root, onion), old = process.env.TOR_BIN
    try {
        mkdirSync(directory); writeFileSync(join(directory, "hostname"), onion); writeFileSync(join(directory, "hs_ed25519_secret_key"), "synthetic-not-a-real-key")
        const config = tor_configuration(f.root, onion, new URL("http://127.0.0.1:1234"))
        assert.match(config, /HiddenServicePort 80 127.0.0.1:1234/); assert(!config.includes("synthetic-not-a-real-key"))
        assert.throws(() => tor_configuration(f.root, onion, new URL("http://example.com:1234")), /local/)
        process.env.TOR_BIN = join(f.root, "missing-tor")
        await assert.rejects(serve_tor(f.root, onion, new URL("http://127.0.0.1:1234")), /package manager or set TOR_BIN/)
        assert.equal(readFileSync(join(directory, "hs_ed25519_secret_key"), "utf8"), "synthetic-not-a-real-key")
    } finally { if (old === undefined) delete process.env.TOR_BIN; else process.env.TOR_BIN = old; f.close() }
})
