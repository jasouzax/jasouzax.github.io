/* The virtual root may see confidential project names but cannot access or replace their backing mount. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { memory_directory } from "../../../desk/fs/memory.ts"
import { protect_projects } from "../../../desk/fs/protected.ts"
import { can_read, can_create } from "../../../desk/fs/permissions.ts"
import type { fs_node, dir_handle } from "../../../desk/fs/opfs.ts"

test("confidential mounts expose names with no readable or writable backing store", async () => {
    const root: fs_node = { name: "/", path: "/", kind: "dir", info: "", parent: null, children: [], handle: memory_directory("/"), writable: false }
    protect_projects(root, ["secret"])
    const project = root.children![0].children![0].children![0]
    assert.equal(can_read(project), false)
    assert.equal(can_create(project), false)
    await assert.rejects(async () => { for await (const entry of (project.handle as dir_handle).values()) assert.fail(entry.name) }, /Confidential/)
    const handle = project.handle as dir_handle
    assert.equal(await handle.queryPermission!({ mode: "read" }), "denied")
    assert.equal(await handle.requestPermission!({ mode: "readwrite" }), "denied")
    await assert.rejects(handle.getFileHandle("code.ts", { create: true }), /Confidential/)
    await assert.rejects(handle.getDirectoryHandle("source", { create: true }), /Confidential/)
    await assert.rejects(handle.removeEntry("code.ts"), /Confidential/)
    protect_projects(root, ["secret"])
    assert.equal(root.children![0].children![0].children!.length, 1)
    assert.equal((await (root.handle as dir_handle).getDirectoryHandle("srv")).name, "srv")
})
