/* A package marker, independent of the current working directory, excludes development actions. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { spawnSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { parse_cli } from "../../../src/cli/parse.ts"
import { resolve_invocation } from "../../../src/cli/run.ts"
import { process_graph } from "../../../src/cli/schedule.ts"

test("packaged test/build are rejected even when cwd is the full source checkout", t => {
    const root = mkdtempSync(join(tmpdir(), "jazu-source-guard-")), file = join(root, "src/cli/source.ts")
    t.after(() => rmSync(root, { recursive: true, force: true })); mkdirSync(join(root, "src/cli"), { recursive: true })
    copyFileSync(resolve("src/cli/source.ts"), file)
    writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module", version: "1", main: "src/cli/bootstrap.cjs", jazu_build: { built_at: "2026-12-06T00:00:00Z" } }))
    for (const action of ["test", "build"]) {
        const result = spawnSync(process.execPath, ["--input-type=module", "-e", `const m = await import(${JSON.stringify(pathToFileURL(file).href)}); m.require_source(${JSON.stringify(action)})`], { cwd: process.cwd(), encoding: "utf8", windowsHide: true })
        assert.equal(result.status, 1); assert.match(result.stderr, /executable, not a script/)
    }
})
test("new developer targets have equivalent word, short and long forms", () => {
    for (const [word, short, long] of [["test executable", "-tx", "--test-executable"], ["build executable", "-bx", "--build-executable"], ["build pack", "-bp", "--build-pack"], ["test artifacts", "-ta", "--test-artifacts"]]) {
        assert.deepEqual(parse_cli(word.split(" ")).actions, parse_cli([short]).actions)
        assert.deepEqual(parse_cli([short]).actions, parse_cli([long]).actions)
    }
    assert.deepEqual(parse_cli(["test", "browser", "desk", "--", "--headed"]).actions[0].args, ["--headed"])
})

test("all respects its working directory, skips unavailable source tasks and requires host login", t => {
    const root = mkdtempSync(join(tmpdir(), "jazu-all-"))
    t.after(() => rmSync(root, { recursive: true, force: true }))
    const invocation = resolve_invocation(["all", "--root", root, "--plan"])
    assert(!invocation.actions.some(request => ["test", "build", "all", "cloud"].includes(request.action)))
    assert.equal(invocation.actions.find(request => request.action === "serve")?.values.host_login, "true")
    assert(invocation.actions.every(request => request.values.root === root))
    const graph = process_graph(invocation), gui = graph.find(node => node.request.action === "gui")!, serve = graph.find(node => node.request.action === "serve")!
    assert(gui.needs.some(dependency => dependency.id === serve.id && dependency.when === "ready"))
})
