/* Artifact validation must fail for incomplete inputs without preparing or mutating the checkout. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { build_packages } from "../../../../src/action/test/artifacts.ts"

test("checking missing program artifacts fails and leaves the target untouched", t => {
    const root = mkdtempSync(join(tmpdir(), "jazu-artifact-check-"))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    t.mock.method(console, "warn", () => {})
    assert.throws(() => build_packages({ root, check_only: true }), /required artifact\(s\) missing/)
    assert.deepEqual(readdirSync(root), [])
})
