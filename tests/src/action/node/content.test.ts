import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, basename } from "node:path"
import { content_entries } from "../../../../src/action/node/content.ts"

test("content inventory keeps empty folders and literal filenames while excluding private files", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-content-"))
    try {
        mkdirSync(join(root, "content/empty"), { recursive: true })
        for (const name of ["media.mp4", "--literal", ".env", "server.json"]) writeFileSync(join(root, "content", name), "fixture")
        const entries = content_entries(root, file => ![".env", "server.json"].includes(basename(file)))
        assert(entries.includes("content/empty")); assert(entries.includes("content/--literal")); assert(entries.includes("content/media.mp4"))
        assert(!entries.some(file => file.includes(".env") || file.includes("server.json")))
        symlinkSync(root, join(root, "content/escape"), process.platform === "win32" ? "junction" : "dir")
        assert.throws(() => content_entries(root, () => true), /symlinks/)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
