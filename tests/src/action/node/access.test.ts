import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseEnv } from "node:util"
import { access_literal, access_value, access_variable, append_access,check_new_access } from "../../../../src/action/node/access.ts"
import { parse_target } from "../../../../src/action/node/ssh.ts"
test("private SSH values round-trip punctuation without dotenv escape corruption", () => {
    for (const password of ["p:a@ss", "a#b c", 'a"b', "a'b", "a`b", "a\\n\\b", "a'\"`#\\$()=@:秘密"]) {
        const raw = `person:${password}@host.example:2222=C:/keys/file=key`
        const decoded = parseEnv("SERVER_SSH_TEST=" + access_literal(raw)).SERVER_SSH_TEST
        assert(decoded)
        assert.equal(parse_target(decoded).password, password)
        assert.equal(parse_target(decoded).key, "C:/keys/file=key")
    }
    assert.throws(() => parse_target("base64:!invalid!"), /encoded/)
    assert.equal(access_variable("home-node"), "SERVER_SSH_HOME_NODE")
    assert.throws(() => access_variable("../home"))
    assert.equal(access_value("home", { SERVER_SSH: "user@default", SERVER_SSH_HOME: "user@selected" }), "user@selected")
})
test("saving new node access preserves the existing file byte for byte and refuses replacement", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-node-access-")), file = join(root, ".env")
    try {
        const original = "# Keep this formatting\r\nOTHER='synthetic # value'"
        writeFileSync(file, original)
        assert.equal(append_access(file, "home", "user:synthetic@host").added, true)
        assert(readFileSync(file, "utf8").startsWith(original + "\n"))
        const saved = readFileSync(file, "utf8")
        check_new_access(file,"home","user:synthetic@host")
        assert.throws(()=>check_new_access(file,"home","user:different@host"),/Different access/)
        assert.throws(()=>check_new_access(file,"home"),/Different access/)
        assert.equal(readFileSync(file,"utf8"),saved)
        assert.equal(append_access(file, "home", "user:synthetic@host").added, false)
        assert.equal(readFileSync(file, "utf8"), saved)
        assert.throws(() => append_access(file, "home", "user:different@host"), /already exist/)
        assert.equal(readFileSync(file, "utf8"), saved)
        assert(!existsSync(file + ".jazu-access.lock"))
    } finally { rmSync(root, { recursive: true, force: true }) }
})
