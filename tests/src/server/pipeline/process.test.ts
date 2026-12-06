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

test("cancelling a preparation command closes its entire process tree", { timeout: 15000 }, async () => {
    const controller = new AbortController(), pids: number[] = []
    let log = ""
    const program = "const {spawn}=require('node:child_process');const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:['ignore','inherit','inherit']});console.log('READY:'+process.pid+','+child.pid);setInterval(()=>{},1000)"
    const output = await run_command({ name: "preparation fixture", command: "node", args: ["-e", program], timeout_ms: 10000 }, tmpdir(), { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT }, text => {
        log += text
        const ready = /READY:(\d+),(\d+)/.exec(log)
        if (ready && !controller.signal.aborted) { pids.push(Number(ready[1]), Number(ready[2])); controller.abort() }
    }, [], controller.signal)
    assert.equal(output.result.ok, false)
    assert(output.result.ms < 5000, "Cancellation must not wait for the command timeout")
    assert.equal(pids.length, 2)
    for (const pid of pids) assert.throws(() => process.kill(pid, 0), `Process ${pid} survived cancellation`)
})

test("already cancelled preparation commands never start or log a subprocess", async () => {
    let log = ""
    const output = await run_command({ name: "cancelled", command: "node", args: ["-e", "throw Error('must not run')"] }, tmpdir(), {}, text => { log += text }, [], AbortSignal.abort())
    assert.equal(output.result.ok, false); assert.equal(log, "")
})
