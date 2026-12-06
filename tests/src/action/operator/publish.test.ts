/* CLI publication targets must keep staging Pages, R2 objects and fingerprints separate from production. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { createRequire } from "node:module"

test("publish CLI forwards independent staging and production targets and preserves each fingerprint", { timeout: 60000 }, () => {
    const root = mkdtempSync(join(tmpdir(), "jazu_staging_publish_"))
    try {
        mkdirSync(join(root, "dist/assets/wasm"), { recursive: true })
        writeFileSync(join(root, "config.json"), '{"base_url":"https://example.com"}')
        writeFileSync(join(root, "dist/index.html"), "same site bytes")
        // A real oversized input exercises R2 routing as well as the Pages command.
        writeFileSync(join(root, "dist/assets/wasm/large.wasm"), Buffer.alloc(25 * 1024 * 1024 + 1))
        writeFileSync(join(root, "dist/.jazu_output.json"), '["index.html","assets/wasm/large.wasm"]')
        mkdirSync(join(root, "node_modules/wrangler/bin"), { recursive: true })
        writeFileSync(join(root, "node_modules/wrangler/bin/wrangler.js"), `const fs=require('fs');fs.mkdirSync(process.env.WRANGLER_CACHE_DIR,{recursive:true});fs.appendFileSync('calls.jsonl',JSON.stringify(process.argv.slice(2))+'\\n')`)
        const publish = (branch: string) => execFileSync(process.execPath, [resolve("src/main.ts"), "cloud", "publish", "--root", root, "--skip_build", "--branch", branch, "--pages_project", `site-${branch}`, "--assets_bucket", `assets-${branch}`, "--state_file", join(root, `${branch}.json`)], { env: { ...process.env, CLOUDFLARE_API_TOKEN: "test-only" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
        assert.match(publish("staging"), /"deployed":true/)
        assert(existsSync(join(root, ".cache/wrangler")))
        assert(!existsSync(join(root, "node_modules/.cache")))
        const stage_state = readFileSync(join(root, "staging.json"), "utf8")
        assert.match(publish("master"), /"deployed":true/)
        assert.equal(readFileSync(join(root, "staging.json"), "utf8"), stage_state)
        assert.match(publish("staging"), /"reason":"unchanged"/)
        const calls = readFileSync(join(root, "calls.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line) as string[])
        assert.equal(calls.length, 4)
        for (const [offset, branch] of [[0, "staging"], [2, "master"]] as const) {
            assert.deepEqual(calls[offset].slice(0, 4), ["r2", "object", "put", `assets-${branch}/assets/wasm/large.wasm`])
            assert.equal(calls[offset + 1][0], "pages")
            assert.equal(calls[offset + 1][calls[offset + 1].indexOf("--project-name") + 1], `site-${branch}`)
            assert.equal(calls[offset + 1][calls[offset + 1].indexOf("--branch") + 1], branch)
        }
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("packaged Electron publication preserves R2 and Pages arguments across the Wrangler launcher", { skip: process.platform !== "win32", timeout: 30000 }, () => {
    const root = mkdtempSync(join(tmpdir(), "jazu_packaged_publish_"))
    try {
        mkdirSync(join(root, "dist/assets/wasm"), { recursive: true })
        writeFileSync(join(root, "dist/index.html"), "site")
        writeFileSync(join(root, "dist/assets/wasm/program.wasm"), "large fixture")
        writeFileSync(join(root, "dist/.jazu_output.json"), JSON.stringify(["index.html", "assets/wasm/program.wasm"]))
        mkdirSync(join(root, "node_modules/wrangler/bin"), { recursive: true })
        mkdirSync(join(root, "node_modules/wrangler/wrangler-dist"), { recursive: true })
        // Match the installed launcher's process boundary and yargs' Electron argv convention.
        writeFileSync(join(root, "node_modules/wrangler/bin/wrangler.js"), `const {spawnSync}=require('node:child_process');const path=require('node:path');process.exit(spawnSync(process.execPath,['--no-warnings',...process.execArgv,path.join(__dirname,'../wrangler-dist/cli.js'),...process.argv.slice(2)],{stdio:'inherit',env:process.env}).status)`)
        writeFileSync(join(root, "node_modules/wrangler/wrangler-dist/cli.js"), `const args=process.argv.slice(process.versions.electron&&!process.defaultApp?1:2);if(!['r2','pages'].includes(args[0]))throw Error('Wrong command boundary');let callbacks=0;process.stderr.write(Buffer.alloc(0),()=>callbacks++);process.stderr.write(Buffer.alloc(0),'utf8',()=>callbacks++);setImmediate(()=>{if(callbacks!==2)throw Error('Empty writes lost their callbacks');require('node:fs').appendFileSync('calls.jsonl',JSON.stringify(args)+'\\n')})`)
        const electron = createRequire(import.meta.url)("electron") as string
        const entry = pathToFileURL(resolve("src/action/cloud/publish.ts")).href
        const code = `import {publish_pages} from ${JSON.stringify(entry)};console.log(JSON.stringify(publish_pages(${JSON.stringify(root)},${JSON.stringify(join(root,"dist"))},'site-staging',{limit:5,assets_bucket:'assets-staging',branch:'staging'})))`
        execFileSync(electron, ["--input-type=module", "-e", code], { cwd: root, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CLOUDFLARE_API_TOKEN: "test-only" }, stdio: "pipe" })
        const calls = readFileSync(join(root, "calls.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line))
        assert.deepEqual(calls[0].slice(0, 4), ["r2", "object", "put", "assets-staging/assets/wasm/program.wasm"])
        assert.deepEqual(calls[1].slice(0, 2), ["pages", "deploy"])
        assert.equal(calls[1][calls[1].indexOf("--branch") + 1], "staging")
    } finally { rmSync(root, { recursive: true, force: true }) }
})
