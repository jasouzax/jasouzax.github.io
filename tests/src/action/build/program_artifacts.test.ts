import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { gzipSync, gunzipSync } from "node:zlib"
import { archive_files, pack_programs, restore_programs, unpack_verified, validate_manifest } from "../../../../src/action/build/program_artifacts.ts"
import type { artifact_manifest } from "../../../../src/action/build/program_artifacts.ts"

const hash = (data: Buffer | string) => createHash("sha256").update(data).digest("hex")
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "public-programs-")), wasm = Buffer.from("synthetic-wasm-test-input")
    mkdirSync(join(root, "desk/program/demo"), { recursive: true }); mkdirSync(join(root, "build/demo"), { recursive: true })
    writeFileSync(join(root, "desk/program/demo/program.json"), JSON.stringify({ name: "demo", extension: "tar.gz", sha256: hash(wasm) }))
    for (const [name, data] of Object.entries({ "demo.wasm": wasm, "demo.js": "export default 1", "demo-LICENSE": "Synthetic test license", "demo-source.tar.gz": "Synthetic test source" })) writeFileSync(join(root, "build/demo", name), data)
    // Unrelated build files are never included.
    writeFileSync(join(root, "build/demo/.env"), "SYNTHETIC_PRIVATE=excluded")
    execFileSync("git", ["init", "-q"], { cwd: root }); execFileSync("git", ["add", "desk/program"], { cwd: root })
    const packed = pack_programs(root)
    const save = (manifest = packed.manifest) => writeFileSync(join(root, "desk/program/artifacts.json"), JSON.stringify(manifest))
    save()
    return { root, ...packed, save, clear: () => rmSync(join(root, "build"), { recursive: true }), cleanup: () => rmSync(root, { recursive: true, force: true }) }
}
function repin(manifest: artifact_manifest, archive: Buffer): artifact_manifest {
    const sha256 = hash(archive)
    return { ...manifest, sha256, bytes: archive.length, url: `https://staging.jasouza.com/assets/wasm/bootstrap/programs-${sha256}.tar.gz` }
}
test("clean checkouts restore only pinned public inputs, then reuse verified local files", async () => {
    const f = fixture()
    try {
        assert.equal(f.manifest.files.length, 4); assert(!f.manifest.files.some(file => file.path.endsWith(".env")))
        f.clear(); let calls = 0
        const request = (async (url, options) => { calls++; assert.equal(url, f.manifest.url); assert.equal(options?.credentials, "omit"); assert.equal(options?.redirect, "error"); return new Response(new Uint8Array(f.archive)) }) as typeof fetch
        assert.equal(await restore_programs(f.root, request), "restored")
        assert.equal(await restore_programs(f.root, request), "cached"); assert.equal(calls, 1)
        writeFileSync(join(f.root, "build/demo/demo.js"), "corrupt")
        assert.equal(await restore_programs(f.root, request), "restored"); assert.equal(calls, 2)
        assert.equal(readFileSync(join(f.root, "build/demo/demo.js"), "utf8"), "export default 1")
    } finally { f.cleanup() }
})
test("download corruption, size overflow and unsafe archives leave existing build outputs untouched", async () => {
    const f = fixture()
    try {
        const sentinel = join(f.root, "build/demo/demo.js"); writeFileSync(sentinel, "keep")
        for (const bytes of [Buffer.from("corrupt"), Buffer.alloc(f.archive.length + 1)]) {
            await assert.rejects(restore_programs(f.root, (async () => new Response(bytes)) as typeof fetch), /integrity|pinned size/)
            assert.equal(readFileSync(sentinel, "utf8"), "keep")
        }
        const malicious = archive_files([{ path: "../outside", data: Buffer.from("unsafe") }]); f.save(repin(f.manifest, malicious))
        await assert.rejects(restore_programs(f.root, (async () => new Response(new Uint8Array(malicious))) as typeof fetch), /unsafe archive/)
        assert.equal(readFileSync(sentinel, "utf8"), "keep"); assert(!existsSync(join(f.root, "outside")))
    } finally { f.cleanup() }
})
test("archive parser rejects links, duplicate files, changed bytes and missing end markers", () => {
    const f = fixture()
    try {
        const raw = gunzipSync(f.archive), variants: Buffer[] = []
        const link = Buffer.from(raw); link[156] = 50; link.fill(32, 148, 156)
        link.write(link.subarray(0, 512).reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148); variants.push(link)
        const changed = Buffer.from(raw); changed[512] ^= 1; variants.push(changed)
        variants.push(raw.subarray(0, raw.length - 1024))
        for (const bytes of variants) { const archive = gzipSync(bytes); assert.throws(() => unpack_verified(archive, repin(f.manifest, archive)), /archive|integrity/) }
        const first = f.manifest.files[0], data = readFileSync(join(f.root, first.path)), duplicate = archive_files([{ path: first.path, data }, { path: first.path, data }])
        assert.throws(() => unpack_verified(duplicate, repin(f.manifest, duplicate)), /unsafe archive/)
    } finally { f.cleanup() }
})
test("a destination directory link is rejected before download or external writes", async () => {
    const f = fixture(), outside = mkdtempSync(join(tmpdir(), "programs-outside-"))
    try {
        rmSync(join(f.root, "build/demo"), { recursive: true })
        symlinkSync(outside, join(f.root, "build/demo"), process.platform === "win32" ? "junction" : "dir")
        await assert.rejects(restore_programs(f.root, (async () => { throw Error("must not download") }) as typeof fetch), /cannot contain links/)
        assert(!existsSync(join(outside, "demo.wasm")))
        rmSync(outside, { recursive: true })
        await assert.rejects(restore_programs(f.root, (async () => { throw Error("must not download") }) as typeof fetch), /cannot contain links/)
    } finally { f.cleanup(); rmSync(outside, { recursive: true, force: true }) }
})
test("manifests require the exact program inventory, declared WASM checksum and committed recipes", () => {
    const f = fixture()
    try {
        assert.throws(() => validate_manifest(f.root, { ...f.manifest, files: [] }), /Missing/)
        assert.throws(() => validate_manifest(f.root, { ...f.manifest, url: "https://example.com/programs.tar.gz" }), /pinned public/)
        assert.throws(() => validate_manifest(f.root, { ...f.manifest, files: f.manifest.files.map(file => file.path.endsWith(".wasm") ? { ...file, sha256: "a".repeat(64) } : file) }), /WASM integrity/)
        writeFileSync(join(f.root, "desk/program/demo/program.json"), "{}")
        assert.throws(() => validate_manifest(f.root, f.manifest), /Commit program recipe/)
    } finally { f.cleanup() }
})
