import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { public_files } from "../../../shared/content/public_files.ts"
import { published_file, mount_public_files } from "../../../desk/fs/public.ts"
import { memory_directory } from "../../../desk/fs/memory.ts"
import { check_permissions, can_create } from "../../../desk/fs/permissions.ts"
import type { fs_node } from "../../../desk/fs/opfs.ts"

const payload = new TextEncoder().encode("published bytes")
const entry = { path: "/srv/projects/demo/read me.txt", size: payload.length, sha256: createHash("sha256").update(payload).digest("hex") }
const manifest = { directories: ["/srv/projects", "/srv/projects/demo", "/srv/events", "/srv/blogs"], files: [entry] }

test("published files are lazy, verified, retry failures and keep root edits only in memory", async () => {
    let requests = 0
    const fetcher = (async (url, options) => {
        requests++
        assert.equal(url, "/srv/projects/demo/read%20me.txt")
        assert.equal(options?.credentials, "omit"); assert.equal(options?.redirect, "error")
        return new Response(requests === 1 ? new Uint8Array(payload.length).fill(1) : payload)
    }) as typeof fetch
    const file = published_file(entry, fetcher)
    assert.equal(requests, 0); assert.equal(file.metadata?.size, payload.length)
    assert.equal(file.metadata?.preview, false)
    await assert.rejects(file.getFile(), /integrity mismatch/)
    assert.equal(await (await file.getFile()).text(), "published bytes")
    assert.equal(file.metadata?.preview, true)
    assert.equal(await (await file.getFile()).text(), "published bytes"); assert.equal(requests, 2)
    const writer = await file.createWritable!(); await writer.write("local imitation"); await writer.close()
    assert.equal(await (await file.getFile()).text(), "local imitation"); assert.equal(requests, 2)
    assert.equal(file.metadata?.size, "local imitation".length)
})

test("public metadata allows listing and permissions without downloading file bodies", async () => {
    const root = memory_directory("/")
    await mount_public_files(root, manifest)
    const srv = await root.getDirectoryHandle("srv")
    const names: string[] = []
    for await (const handle of srv.values()) names.push(handle.name)
    assert.deepEqual(names.sort(), ["blogs", "events", "projects"])
    const folder = await (await srv.getDirectoryHandle("projects")).getDirectoryHandle("demo")
    const file = await folder.getFileHandle("read me.txt")
    const parent: fs_node = { name: "demo", path: "/srv/projects/demo", kind: "dir", info: "", parent: null, children: [], handle: folder, writable: false }
    const node: fs_node = { ...parent, name: file.name, path: entry.path, kind: "file", parent, handle: file }
    await check_permissions([node])
    assert.notEqual(node.content_readable, false)
    assert.equal(can_create(parent), false)
    assert.equal(file.metadata?.size, payload.length)
})

test("public manifests reject traversal, writes outside srv, duplicate entries and file parents", () => {
    assert.deepEqual(public_files(manifest), manifest)
    for (const path of ["/home/user/secret", "/srv/../home/user", "/srv/projects//demo", "/srv/a\\b", "/srv/a\0b"]) assert.throws(() => public_files({ directories: [path], files: [] }))
    assert.throws(() => public_files({ ...manifest, files: [entry, entry] }))
    assert.throws(() => public_files({ directories: ["/srv/projects"], files: [entry] }))
    assert.throws(() => public_files({ ...manifest, files: [{ ...entry, size: -1 }] }))
    assert.throws(() => public_files({ ...manifest, files: [{ ...entry, sha256: "bad" }] }))
})

test("published reads cancel oversized bodies before accepting them", async () => {
    let cancelled = false
    const file = published_file(entry, (async () => new Response(new ReadableStream({
        start(controller) { controller.enqueue(new Uint8Array(entry.size + 1)) }, cancel() { cancelled = true },
    }))) as typeof fetch)
    await assert.rejects(file.getFile(), /too large/)
    assert.equal(cancelled, true)
})

test("public mounts reject a native or picked root before creating a directory", async () => {
    let created = false
    const root = memory_directory("/")
    const { mount: _mount, ...picked } = root
    picked.getDirectoryHandle = async () => { created = true; throw Error("Unexpected filesystem write") }
    await assert.rejects(mount_public_files(picked, manifest), /shared virtual filesystem/)
    assert.equal(created, false)
})
