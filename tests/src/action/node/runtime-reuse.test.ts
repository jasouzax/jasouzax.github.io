import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createRequire } from "node:module"
import { runInNewContext } from "node:vm"
import { runtime_inputs, runtime_check_program, runtime_dockerfile, reusable_runtime } from "../../../../src/action/node/runtime.ts"
import { stream_command } from "../../../../src/action/node/command.ts"

test("runtime reuse checks dependencies, native sources, recipe and every packaged program", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-runtime-"))
    const put = (name: string, content: string) => { mkdirSync(join(root, name, ".."), { recursive: true }); writeFileSync(join(root, name), content) }
    try {
        put("package.json", JSON.stringify({ dependencies: { electron: "40.0.0", example: "1.0.0" } }))
        put("package-lock.json", JSON.stringify({ packages: { "node_modules/electron": { version: "40.0.0" }, "node_modules/example": { version: "1.0.0" } } }))
        put("node_modules/example/package.json", '{"version":"1.0.0"}')
        put("Dockerfile", "ARG NODE_IMAGE=node:24-bookworm-slim\nARG TERRAFORM_IMAGE=hashicorp/terraform:1.17.2\nUSER jazu\n")
        for (const file of ["src/cli/launcher.c", "src/action/build/native.ts", "src/action/operator/container/layers.ts", "build/app/app.js"]) put(file, "verified")
        const expected = runtime_inputs(root)!, require = createRequire(import.meta.url)
        const check = (electron = "40.0.0") => {
            let result: any
            runInNewContext(runtime_check_program(expected, root), { process, console: { log(value: string) { result = JSON.parse(value) } }, require(name: string) { return name === "node:child_process" ? { execFileSync: () => electron } : require(name) } })
            return result.compatible
        }
        assert.equal(check(), true)
        assert.equal(check("41.0.0"), false)
        for (const [file, value] of [["node_modules/example/package.json", '{"version":"2.0.0"}'], ["src/cli/launcher.c", "changed"], ["Dockerfile", "different"], ["build/app/app.js", "changed"]]) {
            const original = readFileSync(join(root, file), "utf8"); put(file, value); assert.equal(check(), false, file); put(file, original)
        }
        const file = runtime_dockerfile(root, "sha256:abc")
        const dockerfile = readFileSync(file, "utf8")
        assert.match(dockerfile, /FROM sha256:abc/)
        assert.match(dockerfile, /rmSync/)
        assert.doesNotMatch(dockerfile, /COPY \.env/)
        assert.match(dockerfile, /USER jazu/)
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("long build output stays bounded and errors omit private diagnostics", async () => {
    await stream_command(process.execPath, ["-e", "process.stderr.write('x'.repeat(5*1024*1024))"], process.cwd(), process.env, 10000)
    await assert.rejects(stream_command(process.execPath, ["-e", "process.stderr.write('private-token: no space left on device');process.exit(1)"], process.cwd(), process.env, 10000), error => error instanceof Error && error.message.includes("storage exhausted") && !error.message.includes("private-token"))
})

test("verified runtime is tagged from its immutable ID before Dockerfile use", async () => {
    const calls: string[][] = [], image = `sha256:${"a".repeat(64)}`
    const base = await reusable_runtime(process.cwd(), "test-container", async (_file, args) => {
        calls.push(args)
        return args[0] === "exec" ? '{"compatible":true}' : args[0] === "inspect" ? image : ""
    })
    assert.equal(base, `jazu-runtime-cache:${"a".repeat(64)}`)
    assert.deepEqual(calls.at(-1), ["tag", image, base])
})
