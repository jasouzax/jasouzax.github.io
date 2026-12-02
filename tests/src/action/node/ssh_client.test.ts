import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"

test("a fresh SSH controller uses portable crypto without loading optional native accelerators", () => {
    const entry = new URL("../../../../src/action/node/ssh_client.ts", import.meta.url).href
    const loader = new URL("../../../../node_modules/tsx/dist/loader.mjs", import.meta.url).href
    const program = `import ssh from ${JSON.stringify(entry)};import{createRequire}from'node:module';const require=createRequire(${JSON.stringify(entry)});const crypto=require('ssh2/lib/protocol/crypto.js');if(crypto.bindingAvailable)throw Error('Native SSH acceleration loaded');if(Object.keys(require.cache).some(file=>/cpu-features/.test(file)))throw Error('Native CPU probing loaded');console.log(typeof ssh.Client);`
    assert.equal(execFileSync(process.execPath, ["--import", loader, "--input-type=module", "-e", program], { encoding: "utf8", windowsHide: true }).trim(), "function")
})
