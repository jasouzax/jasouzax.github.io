import { test } from "node:test"
import assert from "node:assert/strict"
import { connected_directory, mount_overlay, mount_path, default_mount_point } from "../../../desk/menu/computes/mounts.ts"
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

test("new drives use safe named mount points under media", () => {
    assert.equal(default_mount_point("Shared files"), "/media/Shared files")
    assert.equal(default_mount_point("Drive/Team\\Backup"), "/media/Drive_Team_Backup")
    assert.equal(default_mount_point(".."), "/media/Filesystem")
    assert.equal(default_mount_point("  "), "/media/Filesystem")
    assert.equal(mount_path(default_mount_point("Archive")), "/media/Archive")
})

test("nested mount enumeration exposes the configured name instead of the provider name", async () => {
    const source = memory_directory("Filesystem 1"), writer = await (await source.getFileHandle("hello.txt", { create: true })).createWritable!(); await writer.write("Mounted bytes"); await writer.close()
    const media = mount_overlay("media", async () => memory_directory("media"), new Map([["Archive Drive", source]]))
    const entries = []; for await (const entry of media.values()) entries.push(entry)
    assert.deepEqual(entries.map(entry => entry.name), ["Archive Drive"])
    assert.equal(await (await (await media.getDirectoryHandle("Archive Drive")).getFileHandle("hello.txt")).getFile().then(file => file.text()), "Mounted bytes")
    const nested = mount_overlay("root", async () => memory_directory("root"), new Map([["media/Archive Drive", source]]))
    const folder = await (await nested.getDirectoryHandle("media")).getDirectoryHandle("Archive Drive")
    assert.equal(folder.name, "Archive Drive"); assert.equal(await (await (await folder.getFileHandle("hello.txt")).getFile()).text(), "Mounted bytes")
})

test("nested native-style handles remain writable but reconnects revoke retained handles", async () => {
    const first=memory_directory("drive"), second=memory_directory("drive")
    const folder=await first.getDirectoryHandle("child",{create:true}); await second.getDirectoryHandle("child",{create:true})
    // Browser directory lookups may return a fresh JS wrapper for the same directory.
    const fresh = (root: typeof first) => ({...root, async getDirectoryHandle(name: string, options?: {create?: boolean}) { return {...await root.getDirectoryHandle(name,options)} }})
    let source=fresh(first)
    const view=connected_directory("drive",async()=>source), nested=await view.getDirectoryHandle("child"), handle=await nested.getFileHandle(".jazu-desktop.json",{create:true}), writer=await handle.createWritable!()
    await writer.write("original layout"); await writer.close(); assert.equal(await (await handle.getFile()).text(),"original layout")
    const pending=await handle.createWritable!(); await pending.write("pending edit"); source=fresh(second)
    await assert.rejects(pending.close(),{name:"NotAllowedError"}); await assert.rejects(nested.getFileHandle(".jazu-desktop.json",{create:true}),{name:"NotAllowedError"})
    assert.equal(await (await (await folder.getFileHandle(".jazu-desktop.json")).getFile()).text(),"original layout")
    await assert.rejects((await second.getDirectoryHandle("child")).getFileHandle(".jazu-desktop.json"),{name:"NotFoundError"})
})
