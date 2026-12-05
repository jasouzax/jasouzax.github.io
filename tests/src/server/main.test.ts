import { test } from "node:test"
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("pipeline shutdown closes its listener without exiting its owning node or retaining signal handlers", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-listener-stop-"))
    mkdirSync(join(root, "content"))
    writeFileSync(join(root, "server.json"), JSON.stringify({ site: { project: "demo", dir: ".", branch: "staging" } }))
    const program = `
        import { start_listener } from ${JSON.stringify(new URL("../../../src/server/main.ts", import.meta.url).href)};
        import { once } from 'node:events';
        const before = ['SIGINT', 'SIGTERM'].map(signal => process.listenerCount(signal));
        for (let index = 0; index < 2; index++) {
            const server = start_listener(${JSON.stringify(root)}, {port:'0',host:'127.0.0.1'}, ['pipeline']);
            await once(server, 'listening');
            const closed = once(server, 'close');
            process.emit(index ? 'SIGINT' : 'SIGTERM');
            await closed;
            if (JSON.stringify(before) !== JSON.stringify(['SIGINT','SIGTERM'].map(signal => process.listenerCount(signal)))) throw Error('Signal handlers leaked');
        }
        console.log('LISTENER_STOPPED');
    `
    try {
        const { stdout } = await promisify(execFile)(process.execPath, ["--import", new URL("../../../node_modules/tsx/dist/loader.mjs", import.meta.url).href, "--input-type=module", "-e", program], {
            cwd: root, timeout: 15000, windowsHide: true,
            env: { PATH: process.env.PATH, SYSTEMROOT: process.env.SYSTEMROOT, USERPROFILE: process.env.USERPROFILE, ORIGIN_HMAC_SECRET: "synthetic-listener-secret-at-least-32-characters" },
        })
        assert.match(stdout, /LISTENER_STOPPED/)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
