import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtemp, rm, readFile, symlink, mkdir } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { once } from "node:events"
import { client_home } from "../../../../src/server/net/homes.ts"
import { personal_server } from "../../../../src/server/repo/index.ts"
import { sign_origin } from "../../../../shared/sign.ts"
import { node_mounts } from "../../../../src/server/net/mounts.ts"
const home = { key: "a".repeat(64), username: "alice_0123456789" }

test("client homes confine paths, isolate accounts, publish logical mounts and cannot resurrect after erasure", async () => {
    const root = await mkdtemp(join(tmpdir(), "jazu-homes-")), base = join(root, ".server/client-homes")
    try {
        await client_home(base, home, { op: "write", path: "/source.txt", offset: 0, data: btoa("private"), truncate: true })
        assert.equal(await readFile(join(base, home.key, "home/source.txt"), "utf8"), "private")
        const bob = { key: "b".repeat(64), username: "bob_1234567890" }
        await assert.rejects(client_home(base, bob, { op: "read", path: "/source.txt", offset: 0, length: 10 }), { code: "ENOENT" })
        for (const path of ["/../alice/source.txt", "/.. /source", "/a\\b", "/C:/data", "/NUL", "/COM1.txt", "/CONOUT$", "/x*"]) await assert.rejects(client_home(base, home, { op: "stat", path }), { code: "EACCES" })
        await assert.rejects(client_home(base, home, { op: "rename", path: "/source.txt", to: "/" }), { code: "EACCES" })
        await assert.rejects(client_home(base, home, { op: "remove", path: "/", recursive: true }), { code: "EACCES" })
        await assert.rejects(client_home(base, home, { op: "write", path: "/large", offset: 32 * 1024 * 1024, data: btoa("x") }), { code: "EFBIG" })
        const outside = join(root, "outside"); await mkdir(outside)
        await symlink(outside, join(base, home.key, "home/escape"), process.platform === "win32" ? "junction" : "dir")
        await assert.rejects(client_home(base, home, { op: "write", path: "/escape/leak", offset: 0, data: btoa("x") }), { code: "EACCES" })
        assert.equal(node_mounts(root, { JAZU_NODE_ROLES: "repo" })[`/home/${home.username}`], join(base, home.key, "home"))
        assert.deepEqual(await client_home(base, home, "erase"), { erased: true })
        await assert.rejects(client_home(base, home, { op: "write", path: "/resurrect", offset: 0, data: btoa("x") }), { code: "EACCES" })
        assert.equal(node_mounts(root, { JAZU_NODE_ROLES: "repo" })[`/home/${home.username}`], undefined)
        assert((await client_home(base, bob, { op: "list", path: "/" }) as { entries: unknown[] }).entries.length === 0)
    } finally { await rm(root, { recursive: true, force: true }) }
})

test("Work HTTP verifies body signatures, client labels, replay protection and repository role", async () => {
    const root = await mkdtemp(join(tmpdir(), "jazu-work-http-")), secret = "test-secret-".repeat(4)
    const server = personal_server({ secret, repositories: {}, client_homes: root, roles: ["repo"], host: "127.0.0.1", port: 0 })
    await once(server, "listening")
    const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`, url = origin + "/work-files"
    const body = JSON.stringify({ ...home, operation: { op: "list", path: "/" } })
    try {
        const headers = await sign_origin(new Request(url, { method: "POST", body }), secret, "work-files")
        assert.equal((await fetch(url, { method: "POST", body: body.replace('"list"', '"erase"'), headers })).status, 401)
        assert.equal((await fetch(url, { method: "POST", body, headers })).status, 200)
        assert.equal((await fetch(url, { method: "POST", body, headers })).status, 401)
        const wrong = await sign_origin(new Request(url, { method: "POST", body }), secret, "public")
        assert.equal((await fetch(url, { method: "POST", body, headers: wrong })).status, 401)
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }) }
})
