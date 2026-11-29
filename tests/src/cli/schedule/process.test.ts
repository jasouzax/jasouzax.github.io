/* Verify a real worker binds an ephemeral server, reports its address and terminates its process tree. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { parse_cli } from "../../../../src/cli/parse.ts"
import { load_cli_config } from "../../../../src/cli/config.ts"
import { process_graph } from "../../../../src/cli/schedule.ts"
import { process_launcher, prefixed_output } from "../../../../src/cli/schedule/process.ts"

test("prefixed output preserves partial lines and multibyte text", () => {
    const lines: string[] = [], stream = prefixed_output("make", value => lines.push(value)), bytes = Buffer.from("one\n🔑 partial")
    stream.data(bytes.subarray(0, 6)); stream.data(bytes.subarray(6)); stream.end()
    assert.deepEqual(lines, ["[make] one\n", "[make] 🔑 partial\n"])
})
test("a source worker starts from an independent site and exposes real readiness before shutdown", { timeout: 30000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-worker-"))
    let child: Awaited<ReturnType<ReturnType<typeof process_launcher>>> | undefined
    try {
        mkdirSync(join(root, "dist")); writeFileSync(join(root, "dist/.jazu_output.json"), "{}"); writeFileSync(join(root, "dist/index.html"), "worker is ready")
        writeFileSync(join(root, "config.json"), '{"base_url":"https://example.com"}')
        const invocation = parse_cli(["-ss", ":0"]), loaded = await load_cli_config(invocation, root, root)
        child = await process_launcher(invocation, loaded)(process_graph(invocation)[0], new Map())
        const ready = await child.ready
        assert(ready.url); assert.equal(await (await fetch(ready.url)).text(), "worker is ready")
        await child.stop(); await child.done
        await assert.rejects(fetch(ready.url))
    } finally { await child?.stop(); rmSync(root, { recursive: true, force: true }) }
})
