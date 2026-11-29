/* A public test action must fail clearly outside this repository instead of testing an unrelated working directory. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { join, resolve } from "node:path"
import { tmpdir } from "node:os"
import { spawnSync } from "node:child_process"

test("test subcommands reject an unrelated working directory", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-test-action-"))
    try {
        const result = spawnSync(process.execPath, [resolve("src/main.ts"), "test", "ts"], { cwd: root, encoding: "utf8", windowsHide: true })
        assert.equal(result.status, 1); assert.match(result.stderr, /nothing to test/); assert.deepEqual(readdirSync(root), [])
    } finally { rmSync(root, { recursive: true, force: true }) }
})
