import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, statSync, utimesSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { source_roots, source_files, source_patch_program, source_layer, source_layer_supported } from "../../../../src/action/node/source.ts"
import type { Command } from "../../../../src/action/node/update.ts"

test("source updates preserve unchanged assets, remove obsolete files and replace destination links without following them", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-source-layer-")), app = join(root, "app"), incoming = join(root, "incoming"), outside = join(root, "outside")
    try {
        for (const directory of [app, incoming]) for (const name of source_roots) mkdirSync(join(directory, name), { recursive: true })
        mkdirSync(outside); writeFileSync(join(outside, "private.txt"), "preserve")
        for (const directory of [app, incoming]) {
            for (const name of source_files) writeFileSync(join(directory, name), name === "package.json" ? JSON.stringify({ name: "jazu", version: "0.12.0", dependencies: {} }) : "public metadata")
            writeFileSync(join(directory, "shared/asset.bin"), "a".repeat(200000))
        }
        utimesSync(join(app, "shared/asset.bin"), 1, 1)
        const original = statSync(join(app, "shared/asset.bin")).mtimeMs
        writeFileSync(join(app, "src/obsolete.ts"), "obsolete")
        writeFileSync(join(app, "private-setting.json"), "keep")
        symlinkSync(outside, join(app, "src/nested"), process.platform === "win32" ? "junction" : "dir")
        mkdirSync(join(incoming, "src/nested")); writeFileSync(join(incoming, "src/nested/current.ts"), "current")
        const metadata = join(root, "BUILD.json"), archive = join(root, "source.tar")
        writeFileSync(metadata, JSON.stringify({ version: "old", infra_revision: 1 }))
        execFileSync("tar", ["-cf", archive, "-C", incoming, ...source_roots, ...source_files])
        execFileSync(process.execPath, ["-e", source_patch_program("42", app, archive, metadata)], { stdio: "pipe" })
        assert.equal(statSync(join(app, "shared/asset.bin")).mtimeMs, original, "unchanged large files are not copied into a new layer")
        assert(!existsSync(join(app, "src/obsolete.ts")))
        assert.equal(readFileSync(join(app, "src/nested/current.ts"), "utf8"), "current")
        assert.equal(readFileSync(join(outside, "private.txt"), "utf8"), "preserve")
        assert.equal(readFileSync(join(app, "private-setting.json"), "utf8"), "keep")
        assert.equal(JSON.parse(readFileSync(metadata, "utf8")).infra_revision, 42)
        assert.equal(JSON.parse(readFileSync(join(app, "package.json"), "utf8")).main, "src/cli/bootstrap.cjs")
        assert(!existsSync(archive))
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("source-layer builders have no application mounts, network or private environment and are cleaned on failure", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-source-builder-")), calls: string[][] = []
    const run: Command = async (file, args) => { calls.push([file, ...args]); if (args[0] === "start") throw Error("synthetic patch failure"); return "" }
    try {
        await assert.rejects(source_layer(root, root, "verified-runtime", "jazu-staging:test", "1", run), /synthetic patch failure/)
        const create = calls.find(call => call[1] === "create")!
        assert(create.includes("none")); assert(!create.includes("--mount")); assert(!create.includes("--env"))
        assert(!calls.some(call => call[1] === "commit"))
        assert(calls.some(call => call[1] === "rm" && call.includes("--volumes")))
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("source-layer updates require the recipe's standalone Node major", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-source-runtime-"))
    try {
        writeFileSync(join(root, "Dockerfile"), "ARG NODE_IMAGE=node:24-bookworm-slim\n")
        assert(await source_layer_supported(root, "node", async () => "24.22.3"))
        for (const value of ["legacy", "22.18.0", "not a version"]) assert(!await source_layer_supported(root, "node", async () => value))
    } finally { rmSync(root, { recursive: true, force: true }) }
})
