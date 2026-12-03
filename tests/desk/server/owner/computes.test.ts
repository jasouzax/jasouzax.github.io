import { test } from "node:test"
import assert from "node:assert/strict"
import { Server_Computes } from "../../../../desk/server/owner/computes.ts"
import type { dir_handle } from "../../../../desk/fs/opfs.ts"

test("declared servers replace the legacy entry, retain pinned roots and disappear on owner teardown", () => {
    const active = new Map<string, dir_handle>(), released: string[] = [], requested: string[] = []
    const handles = new Map(["personal", "office"].map(id => [id, { kind: "directory", name: id } as dir_handle]))
    const entries = new Server_Computes((id, name, handle) => { active.set(id, handle); return () => { released.push(id); active.delete(id) } }, id => { requested.push(id); return handles.get(id)! })
    entries.legacy(handles.get("personal")!)
    assert(active.has("personal-server"))
    entries.update([{ id: "personal" }, { id: "office" }, { id: "../invalid" }])
    assert.deepEqual([...active.keys()], ["server-personal", "server-office"])
    assert.equal(active.get("server-office"), handles.get("office"))
    entries.update([{ id: "office" }, { id: "personal" }])
    assert.deepEqual(requested, ["personal", "office"], "updates must preserve roots and loaded file state")
    entries.update([{ id: "office" }]); assert(!active.has("server-personal"))
    entries.update([]); assert.equal(active.size, 0)
    entries.legacy(handles.get("personal")!); assert.equal(active.size, 0, "an explicit empty list never reintroduces a legacy server")
    entries.update([{ id: "office" }]); entries.close(); entries.close()
    assert.equal(active.size, 0)
    entries.update([{ id: "personal" }]); entries.legacy(handles.get("personal")!)
    assert.equal(active.size, 0, "late messages cannot restore entries after logout")
    assert.deepEqual(released, ["personal-server", "server-personal", "server-office", "server-office"])
})
