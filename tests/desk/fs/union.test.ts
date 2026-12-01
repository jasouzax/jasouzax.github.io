import { test } from "node:test"
import assert from "node:assert/strict"
import { union_directory } from "../../../desk/fs/union.ts"
import { memory_directory } from "../../../desk/fs/memory.ts"

test("role directories merge distinct children and keep writes with their owning server", async () => {
    const a = memory_directory("projects"), b = memory_directory("projects")
    const file = await a.getFileHandle("alpha.txt", { create: true }), writer = await file.createWritable!(); await writer.write("alpha"); await writer.close()
    await b.getDirectoryHandle("beta", { create: true })
    const union = union_directory("projects", () => [a, b])
    const names: string[] = []; for await (const child of union.values()) names.push(child.name)
    assert.deepEqual(names, ["alpha.txt", "beta"])
    assert.equal(await (await (await union.getFileHandle("alpha.txt")).getFile()).text(), "alpha")
    const edit = await (await union.getFileHandle("alpha.txt")).createWritable!(); await edit.write("edited"); await edit.close()
    assert.equal(await (await file.getFile()).text(), "edited")
    await union.removeEntry("alpha.txt")
    await assert.rejects(a.getFileHandle("alpha.txt"), { name: "NotFoundError" })
})
test("overlapping logical paths merge directories but refuse ambiguous destructive changes", async () => {
    const a = memory_directory("projects"), b = memory_directory("projects")
    const left = await a.getDirectoryHandle("shared", { create: true }), right = await b.getDirectoryHandle("shared", { create: true })
    await left.getFileHandle("left", { create: true }); await right.getFileHandle("right", { create: true })
    for (const source of [a, b]) await source.getFileHandle("duplicate", { create: true })
    const union = union_directory("projects", () => [a, b]), shared = await union.getDirectoryHandle("shared")
    const names: string[] = []; for await (const child of shared.values()) names.push(child.name)
    assert.deepEqual(names, ["left", "right"])
    await assert.rejects((await union.getFileHandle("duplicate")).createWritable!(), { name: "InvalidModificationError" })
    await assert.rejects(union.removeEntry("shared", { recursive: true }), { name: "InvalidModificationError" })
    assert.equal((await left.getFileHandle("left")).name, "left")
    assert.equal((await right.getFileHandle("right")).name, "right")
})
