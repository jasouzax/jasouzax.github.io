import { test } from "node:test"
import assert from "node:assert/strict"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { detach_runtime_dependencies, prepare_dependency_command } from "../../../../src/server/pipeline/dependencies.ts"
import { child_environment, run_command } from "../../../../src/server/pipeline/process.ts"
import type { Server_Config } from "../../../../src/server/config/repositories.ts"

test("npm ci replaces borrowed modules without changing the shared installation", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-private-install-"))
    try {
        const project = join(root, "project"), shared = join(root, "packaged")
        mkdirSync(project); mkdirSync(shared)
        writeFileSync(join(shared, "preserved.txt"), "shared runtime")
        symlinkSync(shared, join(project, "node_modules"), process.platform === "win32" ? "junction" : "dir")
        writeFileSync(join(project, "package.json"), JSON.stringify({ name: "private-install-test", version: "1.0.0" }))
        writeFileSync(join(project, "package-lock.json"), JSON.stringify({ name: "private-install-test", version: "1.0.0", lockfileVersion: 3, packages: { "": { name: "private-install-test", version: "1.0.0" } } }))
        const step = { name: "Install", command: "npm", args: ["ci", "--ignore-scripts", "--no-audit", "--no-fund"], timeout_ms: 30000 }
        prepare_dependency_command(project, step)
        assert.equal(existsSync(join(project, "node_modules")), false)
        const output = await run_command(step, project, child_environment({ state_dir: join(root, "state") } as Server_Config), () => {})
        assert.equal(output.result.code, 0, output.tail)
        assert.equal(readFileSync(join(shared, "preserved.txt"), "utf8"), "shared runtime")
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("build commands keep borrowed dependencies and private installs stay intact", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-keep-install-"))
    try {
        const shared = join(root, "shared"), project = join(root, "project")
        mkdirSync(shared); mkdirSync(project)
        const modules = join(project, "node_modules")
        symlinkSync(shared, modules, process.platform === "win32" ? "junction" : "dir")
        for (const args of [["run", "build"], ["ci", "--prefix=other"], ["install", "--workspace", "other"]]) {
            prepare_dependency_command(project, { command: "npm", args })
            assert.equal(lstatSync(modules).isSymbolicLink(), true)
        }
        detach_runtime_dependencies(project)
        mkdirSync(modules)
        writeFileSync(join(modules, "private.txt"), "private")
        prepare_dependency_command(project, { command: "npm", args: ["ci"] })
        assert.equal(readFileSync(join(modules, "private.txt"), "utf8"), "private")
    } finally { rmSync(root, { recursive: true, force: true }) }
})
