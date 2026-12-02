import { test } from "node:test"
import assert from "node:assert/strict"
import { tmpdir } from "node:os"
import { run_command } from "../../../../src/server/pipeline/process.ts"

test("pipeline records the terminating signal when a command has no exit code", { skip: process.platform === "win32" }, async () => {
    let log = ""
    const output = await run_command({ name: "signal fixture", command: "node", args: ["-e", "process.kill(process.pid, 'SIGTERM')"], timeout_ms: 5000 }, tmpdir(), { PATH: process.env.PATH }, text => { log += text })
    assert.equal(output.result.ok, false); assert.equal(output.result.code, null)
    assert.match(log, /process terminated by SIGTERM/)
})
