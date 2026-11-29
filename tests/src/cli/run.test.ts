/* Execute the public bootstrap with no content or dependencies in the working directory. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"

test("help, version and plans work independently of content and validate every action before running", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-cli-")), entry = resolve("src/main.ts")
    try {
        const run = (...args: string[]) => spawnSync(process.execPath, [entry, ...args], { cwd: root, encoding: "utf8", windowsHide: true })
        const help = run("help", "test")
        assert.equal(help.status, 0, help.stderr); assert.match(help.stdout, /JAZU \d/); assert.match(help.stdout, /components/)
        assert.equal(run("--version").status, 0)
        const plan = run("-p", "-mw", "-s", ":8080", "-c", "-nra", "-g")
        assert.equal(plan.status, 0, plan.stderr)
        assert.deepEqual(JSON.parse(plan.stdout).actions.map((action: any) => action.action), ["make", "serve", "cloud", "node", "gui"])
        for (const args of [["-m", "--make-wtach"], ["deploy"], ["make-host"], ["test:content"]]) assert.equal(run(...args).status, 2)
        assert.deepEqual(readdirSync(root), [])
    } finally { rmSync(root, { recursive: true, force: true }) }
})
