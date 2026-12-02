import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { owner_bootstrap, persist_owner_reset } from "../../../../src/action/cloud/owner.ts"
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseEnv } from "node:util"
import { resolve_invocation } from "../../../../src/cli/run.ts"
test("bootstrap returns a one-time code and deploys only its digest without rotating an existing claim", () => {
    const env: NodeJS.ProcessEnv = {}, result = owner_bootstrap(env)
    assert.match(result.code!, /^[A-Za-z0-9_-]{43}$/)
    assert.equal(env.OWNER_CLAIM_HASH, createHash("sha256").update(result.code!).digest("hex"))
    assert(!JSON.stringify(env).includes(result.code!))
    assert.deepEqual(owner_bootstrap(env), {})
    assert.deepEqual(owner_bootstrap({ GOOGLE_ADMIN_SUB: "immutable-subject" }), {})
    const existing:NodeJS.ProcessEnv={};assert.deepEqual(owner_bootstrap(existing,true),{});assert.deepEqual(existing,{})
})
test("an explicit no-action subject override schedules a forced cloud reset and preserves unrelated private data", () => {
    const invocation = resolve_invocation(["--GOOGLE_ADMIN_SUB=synthetic-new-subject", "--plan"])
    assert.equal(invocation.actions[0].action, "cloud"); assert.deepEqual(invocation.actions[0].modifiers, ["force"]); assert.equal(invocation.actions[0].values.reset_owner, "true")
    const root = mkdtempSync(join(tmpdir(), "jazu-owner-reset-")), file = join(root, "selected.env"), original = 'UNRELATED="synthetic-only"\nGOOGLE_ADMIN_SUB="previous-subject"\n'
    try {
        assert.throws(() => persist_owner_reset(file, "new-subject"), /existing private/)
        writeFileSync(file, original)
        assert.throws(() => persist_owner_reset(file, "public@example.com"), /never an email/)
        assert.equal(readFileSync(file, "utf8"), original)
        persist_owner_reset(file, "new-subject")
        const result = readFileSync(file, "utf8"); assert(result.startsWith(original)); assert.equal(parseEnv(result).GOOGLE_ADMIN_SUB, "new-subject"); assert.equal(parseEnv(result).UNRELATED, "synthetic-only")
    } finally { rmSync(root, { recursive: true, force: true }) }
})
