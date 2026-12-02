import { test } from "node:test"
import assert from "node:assert/strict"
import { inspect_object_migrations } from "../../../../src/action/cloud/object_migrations.ts"
const account = "a".repeat(32)
const inspect = (scripts: object[], namespaces: object[]) => inspect_object_migrations(account, "staging", "synthetic", (async url => Response.json({ success: true, result: String(url).includes("durable_objects") ? namespaces : scripts })) as typeof fetch)
test("clean bootstrap creates all SQLite classes and existing classes are never replayed", async () => {
    assert.deepEqual(await inspect([], []), { new_tag: "server-v1", new_sqlite_classes: ["Realtime_Hub", "Server_Hub", "Api_Live"] })
    assert.equal(await inspect([{ id: "staging", migration_tag: "server-v1" }], [{ script: "staging", class: "Realtime_Hub" }, { script: "staging", class: "Server_Hub" }, { script: "staging", class: "Api_Live" }]), null)
})
test("a partial deployment adds only missing classes against its actual migration tag", async () => {
    const result = await inspect([{ id: "staging", migration_tag: "realtime-v1" }], [{ script: "staging", class: "Realtime_Hub" }, { script: "production", class: "Server_Hub" }])
    assert.equal(result?.old_tag, "realtime-v1")
    assert.deepEqual(result?.new_sqlite_classes, ["Server_Hub", "Api_Live"])
    assert.notEqual(result?.new_tag, result?.old_tag)
    await assert.rejects(inspect([{ id: "staging" }], [{ script: "staging", class: "Realtime_Hub" }]), /migration tag/)
})
test("namespace discovery follows cursors and denies unsafe or unavailable metadata", async () => {
    const request = (async url => {
        const value = String(url)
        return Response.json(value.includes("/scripts?") ? { success: true, result: [{ id: "staging", migration_tag: "server-v1" }] } : value.includes("cursor=next") ? { success: true, result: [{ script: "staging", class: "Server_Hub" }, { script: "staging", class: "Api_Live" }] } : { success: true, result: [{ script: "staging", class: "Realtime_Hub" }], result_info: { cursors: { after: "next" } } })
    }) as typeof fetch
    assert.equal(await inspect_object_migrations(account, "staging", "synthetic", request), null)
    await assert.rejects(inspect_object_migrations(account, "staging", "synthetic", (async () => Response.json({ success: false }, { status: 403 })) as typeof fetch), /no migration was generated/)
})
