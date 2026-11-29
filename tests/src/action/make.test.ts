/* Invoke the public Make action from an authored site that has no JAZU checkout or dependencies. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"

test("make builds an independent site with a selected config file and ephemeral overrides", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-make-"))
    try {
        mkdirSync(join(root, "content"))
        writeFileSync(join(root, "site.settings.json"), JSON.stringify({ base_url: "https://example.com", languages: { en: {} }, default_language: "en", themes: ["basic"], default_theme: "basic", pwa: { enabled: true } }))
        writeFileSync(join(root, "content", "site.xml"), '<page path="/" name="Independent Site"><desk><window type="text/plain" path="article.txt"/></desk></page><theme name="basic"><style><![CDATA[body { color: black; }]]></style></theme>')
        writeFileSync(join(root, "content", "article.txt"), "Authored in a separate directory")
        const { stdout } = await promisify(execFile)(process.execPath, [resolve("src/main.ts"), "make", "--config", "site.settings.json", "--config.base_url=https://overridden.example.com"], { cwd: root, timeout: 180000, maxBuffer: 1024 * 1024, windowsHide: true })
        assert.match(stdout, /built \d+ pages/)
        assert.match(readFileSync(join(root, "dist/index.html"), "utf8"), /Independent Site/)
        assert.match(readFileSync(join(root, "dist/index.html"), "utf8"), /https:\/\/overridden.example.com/)
        assert.match(readFileSync(join(root, "site.settings.json"), "utf8"), /https:\/\/example.com/)
        assert(!existsSync(join(root, "config.json")))
        assert.equal(readFileSync(join(root, "dist/srv/pages/home/article.txt"), "utf8"), "Authored in a separate directory")
        assert(existsSync(join(root, "dist/service-worker.js")))
        assert(existsSync(join(root, "dist/assets/wasm/manifest.json")))
        for (const name of ["src", "engine", "desk", "shared", "build", "node_modules"]) assert(!existsSync(join(root, name)), `${name} is not required in an authored site`)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
