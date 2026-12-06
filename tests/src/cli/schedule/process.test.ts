/* Verify a real worker binds an ephemeral server, reports its address and terminates its process tree. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { parse_cli } from "../../../../src/cli/parse.ts"
import { load_cli_config, with_environment, refresh_private_config, action_environment } from "../../../../src/cli/config.ts"
import { process_graph } from "../../../../src/cli/schedule.ts"
import { process_launcher, prefixed_output } from "../../../../src/cli/schedule/process.ts"

test("single-action machine output remains valid JSON", () => {
    let result = ""
    const output = prefixed_output("", value => { result += value })
    output.data(Buffer.from('{"status":')); output.data(Buffer.from('"ok"}\n')); output.end()
    assert.deepEqual(JSON.parse(result), { status: "ok" })
})

test("prefixed output preserves partial lines and multibyte text", () => {
    const lines: string[] = [], stream = prefixed_output("make", value => lines.push(value)), bytes = Buffer.from("one\n🔑 partial")
    stream.data(bytes.subarray(0, 6)); stream.data(bytes.subarray(6)); stream.end()
    assert.deepEqual(lines, ["[make] one\n", "[make] 🔑 partial\n"])
})

test("dependent node workers use credentials generated after the graph was loaded", { timeout: 30000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-worker-refresh-"))
    let child: Awaited<ReturnType<ReturnType<typeof process_launcher>>> | undefined
    try {
        writeFileSync(join(root, "config.json"), JSON.stringify({ servers: [{ id: "personal", roles: [] }] }))
        writeFileSync(join(root, ".env"), "")
        const invocation = parse_cli(["node"]), loaded = await load_cli_config(invocation, root, root)
        const launch = await with_environment({ PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, USERPROFILE: process.env.USERPROFILE, HOME: process.env.HOME }, async () => process_launcher(invocation, loaded))
        writeFileSync(join(root, ".env"), `SERVER_AGENT_SECRET=${"a".repeat(40)}\nORIGIN_HMAC_SECRET=${"b".repeat(40)}\nJAZU_ORIGIN=http://127.0.0.1:9\nJAZU_NODE_ID=personal\nJAZU_HTTP_PORT=0\n`)
        const refreshed = refresh_private_config("node", loaded)
        assert.equal(action_environment("node", refreshed, { SERVER_AGENT_SECRET: "override" }, { SERVER_AGENT_SECRET: "shell" }).SERVER_AGENT_SECRET, "override")
        assert.equal(action_environment("node", refreshed, {}, { SERVER_AGENT_SECRET: "shell" }).SERVER_AGENT_SECRET, "shell")
        assert.deepEqual(loaded.private_values, {})
        assert.equal(refresh_private_config("gui", { ...loaded, env_file: join(root, "missing.env") }).private_values, loaded.private_values)
        child = await launch(process_graph(invocation)[0], new Map())
        const timer = setTimeout(() => void child?.stop(), 20000)
        try { await Promise.race([child.ready, child.done.then(code => { throw Error(`Node worker exited before readiness: ${code}`) })]) }
        finally { clearTimeout(timer) }
    } finally { await child?.stop(); await child?.done; rmSync(root, { recursive: true, force: true }) }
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
