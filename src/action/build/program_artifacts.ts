/* Public compiled inputs for clean checkouts; no package-install hooks or deployment credentials. */
import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, copyFileSync } from "node:fs"
import { dirname, join, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync, gunzipSync } from "node:zlib"

const max_archive = 256 * 1024 * 1024, max_output = 384 * 1024 * 1024
const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
type entry = { path: string, bytes: number, sha256: string }
export type artifact_manifest = { version: 1, recipes: string, url: string, bytes: number, sha256: string, files: entry[] }
const extras = ["htop/ncurses-source.tar.gz", "tcc/tcc-sysroot.json", "tcc/tcc-sysroot-LICENSE", "python_suite/python_stdlib.zip", "python_suite/pyodide.asm.js", "python_suite/pyodide-lock.json", "python_suite/pyodide.asm.wasm", "python_suite/numpy-2.0.2-cp312-cp312-pyodide_2024_0_wasm32.whl", "clang/clang.webc"].map(p => `build/${p}`)
const manifest_path = "desk/program/artifacts.json"

export function recipe_digest(root: string): string {
    // Git blob IDs give the same result on Windows and Linux despite checkout line endings.
    const records = execFileSync("git", ["ls-files", "--stage", "-z", "--", "desk/program", "build"], { cwd: root, encoding: "utf8", windowsHide: true }).split("\0").filter(Boolean)
        .filter(line => { const p = line.split("\t")[1]; return p !== manifest_path && (p.startsWith("desk/program/") || /^build\/[^/]+\/custom\//.test(p)) })
    if (!records.length || records.some(line => !/^100(?:644|755) [a-f0-9]{40,64} 0\t/.test(line))) throw Error("Program recipes must be committed regular files")
    const names = records.map(line => line.split("\t")[1])
    if (execFileSync("git", ["diff", "--name-only", "--", ...names], { cwd: root, encoding: "utf8", windowsHide: true }).trim()) throw Error("Commit program recipe changes before packing or restoring")
    return digest(records.sort().join("\0"))
}

function inventory(root: string) {
    const groups: string[][] = [], allowed = new Set(extras), wasm = new Map<string, string>()
    const add = (...paths: string[]) => { groups.push(paths); paths.forEach(p => allowed.add(p)) }
    for (const dir of readdirSync(join(root, "desk/program"), { withFileTypes: true })) {
        const metadata = join(root, "desk/program", dir.name, "program.json")
        if (!dir.isDirectory() || !existsSync(metadata)) continue
        const p = JSON.parse(readFileSync(metadata, "utf8")), name = p.name
        if (name !== dir.name || !/^[a-z0-9_-]+$/.test(name) || !/^[a-z0-9.]+$/.test(p.extension) || !/^[a-f0-9]{64}$/.test(p.sha256)) throw Error("Invalid program metadata")
        const base = `build/${name}/`
        add(base + name + ".wasm"); add(base + name + ".js")
        add(base + "LICENSE", base + name + "-LICENSE")
        add(base + name + "-source." + p.extension)
        allowed.add(base + name + "-port.tar.gz")
        wasm.set(base + name + ".wasm", p.sha256)
        if (name === "busybox") { add(base + "busybox.config"); add(base + "commands.json") }
    }
    if (!wasm.size) throw Error("No declared programs")
    return { groups, allowed, wasm }
}

export function validate_manifest(root: string, value: artifact_manifest): void {
    if (value.version !== 1 || !/^[a-f0-9]{64}$/.test(value.sha256) || value.recipes !== recipe_digest(root) || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > max_archive) throw Error("Invalid or stale program artifact manifest")
    if (value.url !== `https://staging.jasouza.com/assets/wasm/bootstrap/programs-${value.sha256}.tar.gz`) throw Error("Program artifacts must use the pinned public staging asset URL")
    const expected = inventory(root), names = new Set<string>(); let total = 0
    if (!Array.isArray(value.files) || value.files.length > 1024) throw Error("Invalid artifact file count")
    for (const file of value.files) {
        if (!expected.allowed.has(file.path) || names.has(file.path) || !Number.isSafeInteger(file.bytes) || file.bytes < 1 || !/^[a-f0-9]{64}$/.test(file.sha256)) throw Error("Invalid artifact file entry")
        if (expected.wasm.has(file.path) && expected.wasm.get(file.path) !== file.sha256) throw Error("Program artifact differs from its declared WASM integrity")
        names.add(file.path); total += file.bytes
    }
    if (total + value.files.length * 1024 + 1024 > max_output || expected.groups.some(group => !group.some(name => names.has(name)))) throw Error("Missing or oversized program artifacts")
}

function safe_path(root: string, path: string): string {
    if (!/^build\/[a-z0-9_-]+\/[a-zA-Z0-9_.+-]+$/.test(path)) throw Error("Invalid program artifact path")
    let target = resolve(root)
    if (lstatSync(target).isSymbolicLink()) throw Error("Program root must be a real directory")
    for (const part of path.split("/")) {
        target = join(target, part)
        if (lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error("Program artifact paths cannot contain links")
    }
    if (!target.startsWith(resolve(root) + sep)) throw Error("Program artifact escaped the checkout")
    return target
}

// Emit the small regular-file subset of USTAR; no platform tar executable or extraction hooks.
export function archive_files(files: { path: string, data: Buffer }[]): Buffer {
    const blocks: Buffer[] = []
    for (const { path, data } of files) {
        if (Buffer.byteLength(path) > 100) throw Error("Artifact path is too long")
        const header = Buffer.alloc(512)
        header.write(path); header.write("0000644\0", 100); header.write("0000000\0", 108); header.write("0000000\0", 116)
        header.write(data.length.toString(8).padStart(11, "0") + "\0", 124); header.write("00000000000\0", 136)
        header.fill(32, 148, 156); header[156] = 48; header.write("ustar\0", 257); header.write("00", 263)
        header.write(header.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, "0") + "\0 ", 148)
        blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512))
    }
    blocks.push(Buffer.alloc(1024))
    return gzipSync(Buffer.concat(blocks), { level: 6 })
}

export function unpack_verified(archive: Buffer, manifest: artifact_manifest): Map<string, Buffer> {
    if (archive.length !== manifest.bytes || digest(archive) !== manifest.sha256) throw Error("Program archive integrity failed")
    const raw = gunzipSync(archive, { maxOutputLength: max_output }), expected = new Map(manifest.files.map(file => [file.path, file])), files = new Map<string, Buffer>()
    let cursor = 0, ended = false
    while (cursor + 512 <= raw.length) {
        const h = raw.subarray(cursor, cursor + 512)
        if (h.every(byte => byte === 0)) {
            if (raw.length - cursor < 1024 || raw.subarray(cursor).some(byte => byte !== 0)) throw Error("Invalid archive ending")
            cursor = raw.length; ended = true; break
        }
        const field = (start: number, size: number) => h.subarray(start, start + size).toString("utf8").replace(/\0.*$/s, "")
        const name = field(0, 100), declared = expected.get(name), size_field = field(124, 12).trim(), check_field = field(148, 8).trim()
        const checksum = h.reduce((sum, byte, index) => sum + (index >= 148 && index < 156 ? 32 : byte), 0)
        if (!declared || files.has(name) || field(257, 6) !== "ustar" || field(263, 2) !== "00" || h[156] !== 48 || h.subarray(157, 257).some(Boolean) || h.subarray(345).some(Boolean) || !/^[0-7]+$/.test(size_field) || !/^[0-7]+$/.test(check_field) || parseInt(check_field, 8) !== checksum || parseInt(size_field, 8) !== declared.bytes) throw Error("Unexpected or unsafe archive member")
        const end = cursor + 512 + declared.bytes, next = end + (512 - declared.bytes % 512) % 512
        if (next > raw.length || raw.subarray(end, next).some(Boolean)) throw Error("Truncated archive member")
        const data = raw.subarray(cursor + 512, end)
        if (digest(data) !== declared.sha256) throw Error("Program file integrity failed")
        files.set(name, data); cursor = next
    }
    if (!ended || cursor !== raw.length || files.size !== expected.size) throw Error("Incomplete program archive")
    return files
}

export function pack_programs(root: string): { manifest: artifact_manifest, archive: Buffer } {
    const expected = inventory(root), paths = new Set(expected.groups.map(group => group.find(path => existsSync(join(root, path))) ?? group[0]))
    for (const path of expected.allowed) if (!expected.groups.some(group => group.includes(path)) && existsSync(join(root, path))) paths.add(path)
    const files = [...paths].sort().map(path => ({ path, data: readFileSync(safe_path(root, path)) }))
    const archive = archive_files(files), sha256 = digest(archive)
    const manifest: artifact_manifest = { version: 1, recipes: recipe_digest(root), url: `https://staging.jasouza.com/assets/wasm/bootstrap/programs-${sha256}.tar.gz`, bytes: archive.length, sha256, files: files.map(file => ({ path: file.path, bytes: file.data.length, sha256: digest(file.data) })) }
    validate_manifest(root, manifest)
    return { manifest, archive }
}

export async function restore_programs(root: string, request: typeof fetch = fetch): Promise<"cached" | "restored"> {
    const manifest: artifact_manifest = JSON.parse(readFileSync(join(root, manifest_path), "utf8")); validate_manifest(root, manifest)
    const targets = manifest.files.map(file => safe_path(root, file.path))
    if (manifest.files.every((file, index) => existsSync(targets[index]) && lstatSync(targets[index]).isFile() && lstatSync(targets[index]).size === file.bytes && digest(readFileSync(targets[index])) === file.sha256)) return "cached"
    const response = await request(manifest.url, { credentials: "omit", redirect: "error", signal: AbortSignal.timeout(180000) })
    if (!response.ok || !response.body || response.headers.has("content-length") && Number(response.headers.get("content-length")) !== manifest.bytes) throw Error("Program artifact download failed")
    const reader = response.body.getReader(), chunks: Buffer[] = []; let length = 0
    try {
        while (true) { const { done, value } = await reader.read(); if (done) break; length += value.length; if (length > manifest.bytes) throw Error("Program archive exceeds its pinned size"); chunks.push(Buffer.from(value)) }
    } finally { await reader.cancel() }
    const files = unpack_verified(Buffer.concat(chunks), manifest)
    // Verify every byte and path before creating or replacing any build output.
    targets.forEach((_, index) => safe_path(root, manifest.files[index].path))
    mkdirSync(join(root, ".cache"), { recursive: true }); const temporary = mkdtempSync(join(root, ".cache/program-restore-"))
    try {
        for (const [path, data] of files) { const staged = join(temporary, path); mkdirSync(dirname(staged), { recursive: true }); writeFileSync(staged, data) }
        for (const [index, file] of manifest.files.entries()) { const target = safe_path(root, file.path); mkdirSync(dirname(target), { recursive: true }); copyFileSync(join(temporary, file.path), target) }
    } finally { rmSync(temporary, { recursive: true, force: true }) }
    return "restored"
}

async function main() {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..")
    if (process.argv[2] === "pack") {
        const { manifest, archive } = pack_programs(root), target = join(root, ".cache/program-artifacts", `programs-${manifest.sha256}.tar.gz`)
        mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, archive)
        writeFileSync(join(root, manifest_path), JSON.stringify(manifest, null, 2) + "\n")
        console.log(JSON.stringify({ archive: target, bytes: archive.length, files: manifest.files.length, sha256: manifest.sha256 }))
    } else if (!process.argv[2] || process.argv[2] === "restore") console.log(`Public program artifacts: ${await restore_programs(root)}`)
    else throw Error("Usage: node src/action/build/program_artifacts.ts [pack|restore]")
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(() => { console.error("Public program artifact preparation failed; verify the manifest, recipes and staging asset."); process.exitCode = 1 })
