/* Real SQLite and Web Crypto: automatic guests, account claims and ciphertext isolation. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { readFileSync } from "node:fs"
import { work_route, type Work_Env, type Work_Statement } from "../../../cloud/api/work.ts"
import { work_outbox } from "../../../cloud/room/work.ts"
import { Realtime_Hub } from "../../../cloud/room/room.ts"
import { auth_hash, auth_route } from "../../../cloud/api/auth.ts"
import { save_google_grant } from "../../../cloud/api/auth/google.ts"
import { erase_client_homes } from "../../../cloud/api/work/files.ts"
import { personal_server } from "../../../src/server/repo/index.ts"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { once } from "node:events"
import { encrypt_message, decrypt_message, encode_key, generate_owner_key, wrap_room_key, unwrap_room_key } from "../../../shared/work/crypto.ts"
const origin = "https://example.com", base = "/api/_/work/rooms"
const random = () => encode_key(crypto.getRandomValues(new Uint8Array(32)))
type Identity = { cookie: string, csrf: string }
async function fixture() {
    const db = new DatabaseSync(":memory:")
    for (const file of ["0002_work_chat.sql", "0003_google_auth.sql", "0004_guest_messaging.sql", "0005_profile_images.sql", "0006_unstored_keys.sql", "0007_realtime.sql", "0008_push.sql", "0009_passkeys.sql", "0010_owner_subject.sql", "0011_client_homes.sql"]) db.exec(readFileSync(`cloud/db/migrations/${file}`, "utf8"))
    const env: Work_Env = { GOOGLE_ADMIN_SUB: "owner", WORK_FALLBACK_KEY: random(), GOOGLE_CLIENT_ID: "test.apps.googleusercontent.com", DB: { prepare(sql) {
        let values: any[] = []
        const statement: Work_Statement = { bind(...args) { values = args; return statement }, async first<T>() { return db.prepare(sql).get(...values) as T ?? null }, async all<T>() { return { results: db.prepare(sql).all(...values) as T[] } }, async run() { return db.prepare(sql).run(...values) } }
        return statement
    }, async batch(statements) { db.exec("BEGIN"); try { for (const statement of statements) await statement.run(); db.exec("COMMIT") } catch (error) { db.exec("ROLLBACK"); throw error } } } }
    const api = (path: string, who?: Identity, body?: unknown, headers?: Record<string, string>, upstream?: typeof fetch) => work_route(new Request(origin + path, { method: body === undefined ? "GET" : "POST", headers: { origin, cookie: who?.cookie ?? "", "content-type": "application/json", "x-jazu-work": "1", "x-jazu-csrf": who?.csrf ?? "", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), env, { fetch: upstream })
    const client = async (email: string, subject = email): Promise<Identity> => {
        const token = random()
        db.prepare("INSERT OR IGNORE INTO auth_users VALUES (?, ?, 'Test', ?)").run(subject, email, Date.now())
        db.prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, ?)").run(await auth_hash(token), subject, Date.now(), Date.now())
        return { cookie: `__Host-jazu_session=${token}`, csrf: await auth_hash(`csrf\n${token}`) }
    }
    const owner = await client("jason@jasouza.com", "owner")
    db.prepare("INSERT INTO auth_owner (id, subject) VALUES (1, 'owner')").run()
    db.exec("INSERT INTO auth_passkeys VALUES ('primary','owner','public',0,'[]','Primary',1), ('backup','owner','public',0,'[]','Backup',1)")
    db.prepare("INSERT INTO auth_stepups (session_hash, verified_at) SELECT token_hash, ? FROM auth_sessions WHERE subject = 'owner'").run(Date.now())
    const pair = await generate_owner_key()
    const published = await api("/api/_/work/owner-key", owner, { public_jwk: pair.public_jwk })
    assert.equal(published.status, 200)
    const { key_id } = await published.json() as any
    const guest = async (): Promise<Identity> => {
        const response = await api("/api/_/work/session", undefined, {})
        assert.equal(response.status, 200)
        return { cookie: response.headers.get("set-cookie")!.split(";")[0], csrf: (await response.json() as any).csrf }
    }
    const room = async (who: Identity) => {
        const id = crypto.randomUUID(), key = random()
        const body = { id, key_id, owner_wrap: await wrap_room_key(key, pair.public_jwk, id) }
        const response = await api(base, who, body)
        assert.equal(response.status, 201)
        return { id, key, body }
    }
    return { db, env, api, client, owner, pair, key_id, guest, room }
}

test("client files authenticate the room, pin storage and durably erase offline account homes", async () => {
    const f = await fixture(), root = await mkdtemp(join(tmpdir(), "jazu-work-files-"))
    const secret = random(), server = personal_server({ secret, repositories: {}, client_homes: root, roles: ["repo"], host: "127.0.0.1", port: 0 })
    await once(server, "listening")
    const target = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    Object.assign(f.env, { PERSONAL_ORIGIN: target, NODE_ORIGINS: JSON.stringify({ home: target }), ORIGIN_HMAC_SECRET: secret })
    try {
        const alice = await f.client("alice@example.com"), bob = await f.client("bob@example.com"), guest = await f.guest()
        const room = await f.room(alice), guest_room = await f.room(guest), path = `${base}/${room.id}/files`
        const read = { op: "read", path: "/project.txt", offset: 0, length: 32 }
        assert.equal((await f.api(path, bob, read)).status, 404)
        assert.equal((await f.api(`${base}/${guest_room.id}/files`, guest, read)).status, 403)
        assert.equal((await f.api(path, alice, read, { "x-jazu-csrf": "wrong" })).status, 403)
        assert.equal((await f.api(path, alice, { op: "write", path: "/project.txt", offset: 0, data: btoa("confidential"), truncate: true })).status, 200)
        const result = await (await f.api(path, f.owner, read)).json() as any
        assert.equal(atob(result.result.data), "confidential")
        assert.match(result.username, /^alice_[a-f0-9]{10}$/)
        const placement = f.db.prepare("SELECT * FROM work_homes").get() as any
        assert.equal(placement.node_id, "home")
        f.env.PERSONAL_ORIGIN = "http://127.0.0.1:1"
        assert.equal((await f.api(path, alice, read)).status, 200, "changing the primary server never moves an existing home")
        f.env.NODE_ORIGINS = "{}"
        assert.equal((await f.api(path, alice, read)).status, 503, "a missing pinned node must not fall through")
        f.env.NODE_ORIGINS = JSON.stringify({ home: target })
        f.db.prepare("INSERT INTO auth_passkeys VALUES ('alice-key','alice@example.com','public',0,'[]','Primary',1)").run()
        assert.equal((await f.api(path, alice, read)).status, 403, "an unverified passkey session cannot access files")
        f.db.prepare("DELETE FROM auth_passkeys WHERE subject = 'alice@example.com'").run()
        const offline = (async () => { throw new Error("offline") }) as typeof fetch
        const deleted = await auth_route(new Request(origin + "/api/_/auth/account/delete", { method: "POST", headers: { origin, cookie: alice.cookie, "x-jazu-work": "1", "x-jazu-csrf": alice.csrf, "x-jazu-confirm-delete": "account" } }), f.env, { fetch: offline })
        assert.equal(deleted.status, 200)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_homes").get()!.n, 0)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_home_erasures").get()!.n, 1)
        await erase_client_homes(f.env)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_home_erasures").get()!.n, 0)
        assert.equal((await f.api(path, f.owner, read)).status, 403, "revoked rooms cannot reopen deleted files")
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); f.db.close(); await rm(root, { recursive: true, force: true }) }
})

test("offline erasure targets cannot starve another node's pending deletions", async () => {
    const f = await fixture()
    Object.assign(f.env, { ORIGIN_HMAC_SECRET: random(), NODE_ORIGINS: JSON.stringify({ offline: "http://127.0.0.1:1", online: "http://127.0.0.1:2" }) })
    try {
        for (let i = 0; i < 26; i++) f.db.prepare("INSERT INTO work_home_erasures (home_key, username, node_id) VALUES (?, 'client_0123456789', ?)").run(i.toString(16).padStart(64, "0"), i < 25 ? "offline" : "online")
        const upstream = (async request => new URL((request as Request).url).port === "2" ? Response.json({ result: { erased: true } }) : new Response(null, { status: 503 })) as typeof fetch
        await erase_client_homes(f.env, upstream)
        await erase_client_homes(f.env, upstream)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_home_erasures WHERE node_id = 'online'").get()!.n, 0)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_home_erasures WHERE node_id = 'offline'").get()!.n, 25)
    } finally { f.db.close() }
})

test("client fallback keys are immutable, sealed outside D1 and isolated from guests, owners and other accounts", async () => {
    const f = await fixture(), path = "/api/_/work/unstored-key"
    try {
        const client = await f.client("recovery@example.com"), stranger = await f.client("stranger@example.com"), guest = await f.guest()
        const make = async () => { const room = crypto.randomUUID(), key = random(); return { room, key, key_id: f.key_id, owner_wrap: await wrap_room_key(key, f.pair.public_jwk, room) } }
        const first = await make(), other = await make()
        for (const who of [guest, f.owner]) assert.equal((await f.api(path, who, { action: "save", client: first })).status, 403)
        assert.equal((await f.api(path, client, { action: "save", client: first }, { "x-jazu-csrf": "wrong" })).status, 403)
        const results = await Promise.all([first, other].map(client_key => f.api(path, client, { action: "save", client: client_key })))
        const stored = (await results[0].json() as any).client
        assert.deepEqual((await results[1].json() as any).client, stored, "concurrent devices restore the first immutable backup")
        const competitor = stored.room === first.room ? other : first
        assert.equal((await f.api(base, client, { id: competitor.room, owner_wrap: competitor.owner_wrap, key_id: competitor.key_id })).status, 409, "a competing Drive key cannot claim a different room after fallback reservation")
        assert.equal((await f.api(base, client, { id: stored.room, owner_wrap: stored.owner_wrap, key_id: stored.key_id })).status, 201)
        const row = f.db.prepare("SELECT * FROM unstored_keys").get() as any
        assert.equal(row.email, "recovery@example.com"); assert.equal(row.room_id, stored.room)
        assert.equal(row.sealed.includes(stored.key), false)
        assert.deepEqual((await (await f.api(path, client, { action: "load" })).json() as any).client, stored)
        assert.equal((await (await f.api(path, stranger, { action: "load" })).json() as any).client, null)
        const secret = f.env.WORK_FALLBACK_KEY; f.env.WORK_FALLBACK_KEY = random()
        assert.equal((await f.api(path, client, { action: "load" })).status, 503)
        assert.equal((await f.api(path, client, { action: "save", client: other })).status, 503)
        f.env.WORK_FALLBACK_KEY = secret
        f.db.prepare("INSERT INTO unstored_keys VALUES (?, ?, ?, ?, ?)").run("stranger@example.com", "stranger@example.com", crypto.randomUUID(), row.sealed, Date.now())
        assert.equal((await f.api(path, stranger, { action: "load" })).status, 503, "AAD prevents copying a backup to another identity or room")
        const deletion = await auth_route(new Request(origin + "/api/_/auth/account/delete", { method: "POST", headers: { origin, cookie: client.cookie, "x-jazu-work": "1", "x-jazu-csrf": client.csrf, "x-jazu-confirm-delete": "account" } }), f.env)
        assert.equal(deletion.status, 200)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM unstored_keys WHERE subject = 'recovery@example.com'").get()!.n, 0)
    } finally { f.db.close() }
})

test("Drive handoff independently verifies the uploaded key, retains failures and deletes the backup without allowing resurrection", async () => {
    const f = await fixture(), path = "/api/_/work/unstored-key"
    try {
        const client = await f.client("handoff@example.com"), room = await f.room(client)
        const value = { room: room.id, key: room.key, key_id: f.key_id, owner_wrap: room.body.owner_wrap }
        assert.equal((await f.api(path, client, { action: "save", client: value })).status, 200)
        await f.api("/api/_/work/key-file", client, { file_id: "reserved-drive-file" })
        const action = { action: "drive" }
        assert.equal((await f.api(path, client, action)).status, 503, "no Drive credentials keeps the backup")
        await save_google_grant(f.env, client.cookie.split("=")[1], { access_token: "test-drive-access", expires_in: 3600, scope: "https://www.googleapis.com/auth/drive.appdata" })
        let mode = "different"
        const upstream: typeof fetch = async (url, init) => {
            assert.equal(String(url), "https://www.googleapis.com/drive/v3/files/reserved-drive-file?alt=media")
            assert.equal(init?.redirect, "manual"); assert.equal((init?.headers as any).authorization, "Bearer test-drive-access")
            if (mode === "redirect") return new Response(null, { status: 307, headers: { location: "https://untrusted.example/" } })
            return Response.json({ v: 2, client: mode === "different" ? { ...value, key: random() } : value })
        }
        assert.equal((await f.api(path, client, action, {}, upstream)).status, 409)
        mode = "redirect"; assert.equal((await f.api(path, client, action, {}, upstream)).status, 409)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM unstored_keys").get()!.n, 1)
        mode = "matching"
        f.db.exec("CREATE TRIGGER fail_backup_delete BEFORE DELETE ON unstored_keys BEGIN SELECT RAISE(ABORT, 'synthetic delete failure'); END;")
        assert.equal((await f.api(path, client, action, {}, upstream)).status, 503)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_key_promotions").get()!.n, 0, "failed deletion rolls back its completion marker")
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM unstored_keys").get()!.n, 1)
        f.db.exec("DROP TRIGGER fail_backup_delete")
        assert.equal((await f.api(path, client, action, {}, upstream)).status, 200)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM unstored_keys").get()!.n, 0)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_key_promotions").get()!.n, 1)
        assert.equal((await f.api(path, client, { action: "save", client: value })).status, 409, "a stale tab cannot recreate the deleted backup")
        assert.equal((await f.api(path, client, action, {}, upstream)).status, 200, "lost deletion acknowledgements are safe to retry")
    } finally { f.db.close() }
})

test("a delivery outage retains the committed message and outbox; an alarm retries without duplicate messages", async () => {
    const f = await fixture(), original = (globalThis as any).WebSocketRequestResponsePair
    ;(globalThis as any).WebSocketRequestResponsePair = class {}
    try {
        const client = await f.client("delivery@example.com"), room = await f.room(client), source = "a:delivery@example.com", memory = new Map<string, any>()
        let available = false, alarm = 0
        const ctx: any = { getWebSockets: () => [], setWebSocketAutoResponse() {}, storage: { async get(key: string) { return memory.get(key) }, async put(key: string | Record<string, unknown>, value?: unknown) { if (typeof key === "string") memory.set(key, value); else for (const [name, entry] of Object.entries(key)) memory.set(name, entry) }, async delete(key: string) { memory.delete(key) }, async setAlarm(time: number) { alarm = time }, async deleteAlarm() { alarm = 0 } } }
        const hub = new Realtime_Hub(ctx, f.env)
        f.env.REALTIME = { idFromName: name => name, get: id => ({ async fetch(request) { if (id === source) return hub.fetch(request); if (!available) throw new Error("Synthetic recipient outage"); return Response.json({ ok: true }) } }) }
        const id = crypto.randomUUID(), envelope = await encrypt_message(room.key, "Committed despite delivery failure", { room: room.id, id, author: "client" })
        const path = `${base}/${room.id}/messages`
        assert.equal((await f.api(path, client, { id, envelope })).status, 201)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_messages").get()!.n, 1)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM realtime_outbox").get()!.n, 1)
        assert.ok(alarm > Date.now())
        assert.equal((await f.api(path, client, { id, envelope })).status, 200)
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM work_messages").get()!.n, 1)
        available = true; await hub.alarm()
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM realtime_outbox").get()!.n, 0)
        await hub.alarm(); assert.equal(alarm, 0)
        const wrong = await encrypt_message(room.key, "Conflicting owner attempt", { room: room.id, id, author: "owner" })
        for (const statement of await work_outbox(f.env, room.id, id, "a:owner", "owner", JSON.stringify(wrong))) await statement.run()
        assert.equal(f.db.prepare("SELECT count(*) AS n FROM realtime_outbox").get()!.n, 0, "a raced losing author/ciphertext cannot create notification metadata")
    } finally { f.db.close(); (globalThis as any).WebSocketRequestResponsePair = original }
})

test("shared keys roundtrip and owner wrapping authenticates both room and private key", async () => {
    const pair = await generate_owner_key(), key = random(), room = crypto.randomUUID()
    const wrapped = await wrap_room_key(key, pair.public_jwk, room)
    assert.equal(await unwrap_room_key(wrapped, pair.private_jwk, room), key)
    await assert.rejects(unwrap_room_key(wrapped, pair.private_jwk, crypto.randomUUID()))
    await assert.rejects(unwrap_room_key(wrapped, (await generate_owner_key()).private_jwk, room))
    const context = { room, id: crypto.randomUUID(), author: "client" as const }
    const plain = "Hello 世界 👋 <script>unsafe()</script>"
    const envelope = await encrypt_message(key, plain, context)
    assert.equal(await decrypt_message(key, envelope, context), plain)
    assert.notEqual((await encrypt_message(key, plain, context)).iv, envelope.iv)
    for (const changed of [{ ...context, room: crypto.randomUUID() }, { ...context, author: "owner" as const }, { ...context, id: crypto.randomUUID() }]) await assert.rejects(decrypt_message(key, envelope, changed))
    await assert.rejects(encrypt_message(key, " ", context))
    await assert.rejects(encrypt_message(key, "あ".repeat(2700), context))
})

test("automatic guests send ciphertext without invitations; cookies isolate rooms and retries deduplicate", async () => {
    const f = await fixture()
    try {
        const first = await f.guest(), second = await f.guest()
        const room = await f.room(first), other = await f.room(second)
        assert.equal((await f.api(base, first)).status, 403)
        assert.equal((await f.api(`${base}/${other.id}`, first)).status, 404)
        assert.equal((await f.api(`${base}/${room.id}`)).status, 401)
        assert.equal((await f.api(base, undefined, undefined, { authorization: `Bearer ${"old-secret-".repeat(5)}` })).status, 403)
        const id = crypto.randomUUID()
        const message = { id, envelope: await encrypt_message(room.key, "secret guest message", { room: room.id, id, author: "client" }) }
        const path = `${base}/${room.id}/messages`
        assert.equal((await f.api(path, first, message)).status, 201)
        assert.equal((await f.api(path, first, message)).status, 200)
        assert.equal((await f.api(path, f.owner, message)).status, 409)
        assert.equal((await f.api(path, second, message)).status, 404)
        assert.equal((await f.api(path, first, { ...message, author: "owner" })).status, 400)
        const listed = await (await f.api(base, f.owner)).json() as any
        assert.equal(listed.rooms.length, 1, "empty visits are not listed")
        assert.match(listed.rooms[0].email, /^guest\/\d+$/)
        const unwrapped = await unwrap_room_key(listed.rooms[0].owner_wrap, f.pair.private_jwk, room.id)
        const messages = await (await f.api(path, f.owner)).json() as any
        assert.equal(await decrypt_message(unwrapped, messages.messages[0].envelope, { room: room.id, id, author: "client" }), "secret guest message")
        const stored = JSON.stringify(f.db.prepare("SELECT * FROM work_rooms").all()) + JSON.stringify(f.db.prepare("SELECT * FROM work_messages").all())
        assert.equal(stored.includes(room.key), false)
        assert.equal(stored.includes("secret guest message"), false)
        assert.equal(stored.includes('"d":'), false)
        assert.equal((await (await f.api(`${path}?after=${messages.messages[0].seq}`, first)).json() as any).messages.length, 0)
        assert.equal((await (await f.api("/api/_/work/session", first, {})).json() as any).guest_room.id, room.id)
    } finally { f.db.close() }
})

test("guest claims require the original browser; existing account conversations cannot be merged or overwritten", async () => {
    const f = await fixture()
    try {
        const guest = await f.guest(), stranger = await f.guest(), client = await f.client("client@example.com")
        const room = await f.room(guest), path = `${base}/${room.id}`
        assert.equal((await f.api(path + "/bind", client, {})).status, 404)
        const claimed = { cookie: `${client.cookie}; ${guest.cookie}`, csrf: client.csrf }
        assert.equal((await f.api(path + "/bind", claimed, {})).status, 200)
        assert.equal((await f.api(path, guest)).status, 404)
        assert.equal((await f.api(path, client)).status, 200)
        assert.equal((await f.api(path, stranger)).status, 404)
        const fresh_session = await f.api("/api/_/work/session", guest, {})
        const fresh_guest = { cookie: fresh_session.headers.get("set-cookie")!.split(";")[0], csrf: (await fresh_session.json() as any).csrf }
        assert.notEqual(fresh_guest.cookie, guest.cookie, "sign-out after linking creates a new anonymous identity")
        const fresh_room = await f.room(fresh_guest)
        assert.notEqual(fresh_room.id, room.id)
        assert.equal((await f.api(path, fresh_guest)).status, 404)
        const later_guest = await f.guest(), later_room = await f.room(later_guest)
        const conflicted = { cookie: `${client.cookie}; ${later_guest.cookie}`, csrf: client.csrf }
        assert.equal((await f.api(`${base}/${later_room.id}/bind`, conflicted, {})).status, 409)
        assert.equal((f.db.prepare("SELECT google_subject FROM work_rooms WHERE id = ?").get(later_room.id) as any).google_subject, null)
        assert.equal((await f.api(`${base}/${later_room.id}`, later_guest)).status, 200)
        assert.equal((await (await f.api("/api/_/work/session", conflicted, {})).json() as any).room.id, room.id)
        assert.equal((await f.api("/api/_/work/key-file", client, { file_id: "immutable-key-file-0001" })).status, 200)
        assert.equal((await (await f.api("/api/_/work/key-file", client, { file_id: "another-key-file-0002" })).json() as any).file_id, "immutable-key-file-0001")
        assert.equal((await (await f.api("/api/_/work/key-file", await f.client("other@example.com"))).json() as any).file_id, null)
    } finally { f.db.close() }
})

test("messaging rejects CSRF, invalid envelopes and owner key replacement, with durable burst limits", async () => {
    const f = await fixture()
    try {
        assert.equal((await f.api("/api/_/work/session", undefined, {}, { origin: "https://evil.example" })).status, 403)
        assert.equal((await f.api("/api/_/work/session", undefined, {}, { "x-jazu-work": "" })).status, 403)
        const guest = await f.guest(), room = await f.room(guest)
        assert.equal((await f.api(base, guest, room.body, { "x-jazu-csrf": "" })).status, 403)
        assert.equal((await f.api("/api/_/work/owner-key", guest, { public_jwk: f.pair.public_jwk })).status, 403)
        assert.equal((await f.api("/api/_/work/owner-key", f.owner, { public_jwk: (await generate_owner_key()).public_jwk })).status, 409)
        const path = `${base}/${room.id}/messages`
        assert.equal((await f.api(path, guest, { id: crypto.randomUUID(), body: "plaintext" })).status, 400)
        assert.equal((await f.api(path + "?after=-1", guest)).status, 400)
        for (let index = 0; index < 31; index++) {
            const id = crypto.randomUUID()
            const message = { id, envelope: await encrypt_message(room.key, "bounded", { room: room.id, id, author: "client" }) }
            assert.equal((await f.api(path, guest, message)).status, index < 30 ? 201 : 429)
        }
        for (let index = 1; index < 20; index++) await f.guest()
        assert.equal((await f.api("/api/_/work/session", undefined, {})).status, 429)
    } finally { f.db.close() }
})

test("owner pagination includes every client when creation timestamps tie", async () => {
    const f = await fixture()
    try {
        for (let index = 0; index < 101; index++) {
            const id = crypto.randomUUID()
            f.db.prepare("INSERT INTO work_rooms (id,email,token_hash,created_at,owner_wrap) VALUES (?, ?, ?, 100, '{}')").run(id, `guest/${index}`, id)
            f.db.prepare("INSERT INTO work_messages (room_id,id,author,envelope,created_at) VALUES (?,?,'client','{}',100)").run(id, crypto.randomUUID())
        }
        const first = await (await f.api(base, f.owner)).json() as any
        const second = await (await f.api(`${base}?before=${first.next}`, f.owner)).json() as any
        assert.equal(new Set([...first.rooms, ...second.rooms].map(room => room.id)).size, 101)
        assert.equal(second.next, null)
    } finally { f.db.close() }
})
