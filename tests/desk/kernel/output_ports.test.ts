import { test } from "node:test"
import assert from "node:assert/strict"
import { kernel, reset_kernel, make_stream, make_sink, start_process } from "../../../desk/kernel/process.ts"
import type { fs_api } from "../../../desk/kernel/types.ts"
test("child output ports observe stdout/stderr while preserving their downstream streams", async () => {
    reset_kernel()
    const input = make_stream(), downstream: string[] = [], observed: [string, boolean][] = []
    kernel.hooks = { fs: () => ({} as fs_api), programs: async () => ({ emit: async api => { const text = await api.stdin.read(); api.stdout.write(text!); api.stderr.write("diagnostic"); return 0 } }) }
    const child = start_process(["emit"], { stdin: input, stdout: make_sink(value => downstream.push(value)), stderr: make_sink(value => downstream.push(value)) })
    child.listeners.add((text, err) => observed.push([text, err])); input.write("payload")
    assert.equal(await child.done, 0); assert.deepEqual(downstream, ["payload", "diagnostic"]); assert.deepEqual(observed, [["payload", false], ["diagnostic", true]])
    assert.equal(input.ended, false); input.eof(); assert.equal(await input.read(), null); input.write("shell remains open"); assert.equal(await input.read(), "shell remains open")
    reset_kernel(); kernel.hooks = null
})
