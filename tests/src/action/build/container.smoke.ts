/* On a Docker host, run after jazu build container; no provider account or real site is used. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
const docker = promisify(execFile)
test("container native CLI starts without a network and preserves parser exit codes", async () => {
    const help = await docker("docker", ["run", "--rm", "--network=none", "jazu", "help"], { timeout: 60000 })
    assert.match(help.stdout, /JAZU \d/)
    await assert.rejects(docker("docker", ["run", "--rm", "--network=none", "jazu", "--make-wtach"]), (error: any) => error.code === 2 && /make-watch/.test(error.stderr))
})
test("container Make reads its mounted site and installed runtime artifacts", { timeout: 180000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-container-site-"))
    try {
        mkdirSync(join(root, "content"))
        writeFileSync(join(root, "config.json"), JSON.stringify({ base_url: "https://example.com", languages: { en: {} }, default_language: "en", themes: ["basic"], default_theme: "basic" }))
        writeFileSync(join(root, "content/site.xml"), '<page path="/" name="Container Site"><desk/></page><theme name="basic"><style><![CDATA[body{color:black}]]></style></theme>')
        await docker("docker", ["run", "--rm", "--network=none", "--volume", `${root}:/site`, "jazu", "make"], { timeout: 170000, maxBuffer: 1024 * 1024 })
        assert.match(readFileSync(join(root, "dist/index.html"), "utf8"), /Container Site/)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
