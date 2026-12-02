import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { Api_Manager } from "../../../../src/server/api/manager.ts"
import { Api_Registration } from "../../../../src/server/api/registration.ts"
import { Api_Registry } from "../../../../cloud/hub/api_registry.ts"

test("API supervisors reject duplicate node claims before activation and preserve the previous release", { timeout: 20000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-api-registration-")), stored = new Map<string, unknown>(), secret = "k".repeat(40)
    const registry = new Api_Registry({ async get<T>(key: string) { return structuredClone(stored.get(key)) as T | undefined }, async put(key: string, value: unknown) { stored.set(key, structuredClone(value)) } }, { ORIGIN_HMAC_SECRET: secret, NODE_ORIGINS: JSON.stringify({ home: "https://home.example.com", staging: "https://staging.example.com" }) })
    const request = (async (request: Request) => registry.register(request)) as typeof fetch
    const directory = (id: string) => join(root, id)
    const registration = (id: string) => new Api_Registration(directory(id), id, () => "https://example.com", secret, request)
    let home = new Api_Manager(directory("home"), resolve("src/server/api/child.ts"), {}, registration("home"))
    const staging = new Api_Manager(directory("staging"), resolve("src/server/api/child.ts"), {}, registration("staging"))
    try {
        await home.restore(); await staging.restore()
        const source = join(root, "home.auto.js"), candidate = join(root, "staging.auto.js")
        writeFileSync(source, "const api=new API({id:'counter',version:1,access:'public'});api.get('/',()=>1)")
        writeFileSync(candidate, "const api=new API({id:'counter',version:1,access:'public'});api.get('/',()=>2)")
        await home.deploy(source)
        await assert.rejects(staging.deploy(candidate), /counter.*home/)
        assert.equal(staging.releases.size, 0); assert.equal(home.active.size, 1)
        await home.close()
        await assert.rejects(staging.deploy(candidate), /counter.*home/, "offline holders retain their ids")
        const revision = JSON.parse(readFileSync(join(directory("home"), "registry-revision.json"), "utf8")).revision
        home = new Api_Manager(directory("home"), resolve("src/server/api/child.ts"), {}, registration("home"))
        await home.restore(); await home.stop("counter", 1)
        assert(JSON.parse(readFileSync(join(directory("home"), "registry-revision.json"), "utf8")).revision > revision)
        await staging.deploy(candidate)
        assert.equal(staging.active.size, 1)
        assert.equal((await (await registry.owner("counter")).json() as any).node, "staging")
    } finally { await home.close(); await staging.close(); rmSync(root, { recursive: true, force: true }) }
})

test("a lost catalog acknowledgement retries idempotently and never writes signing credentials", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-api-ack-")), stored = new Map<string, unknown>(), secret = "test-signing-credential-".repeat(3)
    const registry = new Api_Registry({ async get<T>(key: string) { return stored.get(key) as T | undefined }, async put(key: string, value: unknown) { stored.set(key, value) } }, { ORIGIN_HMAC_SECRET: secret, NODE_ORIGINS: '{"home":"https://home.example.com"}' })
    let calls = 0
    const registration = new Api_Registration(root, "home", () => "https://example.com", secret, (async request => { const response = await registry.register(request as Request); if (++calls === 1) throw Error("Lost acknowledgement"); return response }) as typeof fetch)
    try {
        await registration.publish(["counter"])
        assert.equal(calls, 2)
        assert.equal((await (await registry.owner("counter")).json() as any).node, "home")
        const state = readFileSync(join(root, "registry-revision.json"), "utf8")
        assert(!state.includes(secret)); assert.deepEqual(JSON.parse(state), { node: "home", revision: 1 })
    } finally { registration.close(); rmSync(root, { recursive: true, force: true }) }
})
