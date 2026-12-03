import { test } from "node:test"
import assert from "node:assert/strict"
import { connected_directory, mount_overlay, mount_path } from "../../../desk/menu/computes/mounts.ts"
import { memory_directory } from "../../../desk/fs/memory.ts"

test("shared mounts revoke retained file handles when disconnected", async () => {
    const shared = memory_directory("shared"); let connected = true
    const view = connected_directory("shared", async () => { if (!connected) throw new DOMException("Disconnected", "NotAllowedError"); return shared })
    const file = await view.getFileHandle("shared.txt", { create: true }), writer = await file.createWritable!()
    await writer.write("Shared bytes"); await writer.close()
    const other = mount_overlay("mnt", async () => memory_directory("mnt"), new Map([["team", view]]))
    assert.equal(await (await (await (await other.getDirectoryHandle("team")).getFileHandle("shared.txt")).getFile()).text(), "Shared bytes")
    connected = false
    await assert.rejects(file.getFile(), { name: "NotAllowedError" })
    await assert.rejects((await other.getDirectoryHandle("team")).getFileHandle("shared.txt"), { name: "NotAllowedError" })
})
test("root-owned mount points include root and reject traversal", () => {
    assert.equal(mount_path("/mnt//team/"), "/mnt/team")
    assert.equal(mount_path("//"), "/")
    for (const path of ["mnt", "/mnt/../home", "/mnt/./x", "/mnt\\x"]) assert.throws(() => mount_path(path))
})
test("a writer opened on one connection cannot commit after reconnecting elsewhere", async () => {
    let source = memory_directory("first")
    const view = connected_directory("mount", async () => source)
    const writer = await (await view.getFileHandle("draft", { create: true })).createWritable!()
    source = memory_directory("second")
    await assert.rejects(writer.write("stale"), { name: "NotAllowedError" })
    await assert.rejects(writer.close(), { name: "NotAllowedError" })
})
