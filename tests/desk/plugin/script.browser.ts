import { test } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { build } from "esbuild"
import { chromium } from "@playwright/test"

test("plugin modules execute only after SRI verification, without blob URLs or an unverified second fetch", { timeout: 60000 }, async () => {
    const source = "window.pluginExecuted=true;export const answer=42;"
    const digest = createHash("sha256").update(source).digest("hex"), path = `/assets/plugins/${digest}.js`
    const loader = (await build({ entryPoints: ["desk/plugin/script.ts"], bundle: true, write: false, format: "esm", platform: "browser", logLevel: "silent" })).outputFiles[0].text
    let tampered = false, script_requests = 0
    const server = createServer((request, response) => {
        response.setHeader("content-security-policy", "default-src 'self'; script-src 'self'; object-src 'none'")
        if (request.url === "/") { response.setHeader("content-type", "text/html"); response.end('<!doctype html><script type="module" src="/entry.js"></script>'); return }
        response.setHeader("content-type", "text/javascript")
        if (request.url === "/loader.js") response.end(loader)
        else if (request.url === "/entry.js") response.end("import {load_script} from '/loader.js';window.loadPlugin=load_script")
        else if (request.url === path) { script_requests++; response.end(tampered ? "window.pluginExecuted=true;export const answer=666;" : source) }
        else { response.statusCode = 404; response.end() }
    })
    server.listen(0, "127.0.0.1"); await once(server, "listening")
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
        browser = await chromium.launch({ headless: true })
        const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
        for (tampered of [false, true]) {
            const page = await browser.newPage()
            try {
                await page.goto(origin); await page.waitForFunction(() => typeof (window as any).loadPlugin === "function")
                const before = script_requests
                const result = await page.evaluate(async ({ path, digest }) => {
                    try { const module = await (window as any).loadPlugin(path, digest); return { answer: module.answer } }
                    catch (error) { return { error: (error as Error).message } }
                }, { path, digest })
                if (tampered) { assert.match(result.error!, /integrity verification failed/); assert.equal(await page.evaluate(() => (window as any).pluginExecuted), undefined) }
                else {
                    assert.equal(result.answer, 42); assert.equal(await page.evaluate(() => (window as any).pluginExecuted), true)
                    await page.evaluate(async ({ path, digest }) => { await (window as any).loadPlugin(path, digest) }, { path, digest })
                }
                assert.equal(script_requests - before, 1)
                for (const reference of ["https://example.invalid/plugin.js", "/arbitrary.js", path + "?changed=1", path + "#changed"]) {
                    const error = await page.evaluate(async ({ reference, digest }) => { try { await (window as any).loadPlugin(reference, digest); return "" } catch (error) { return (error as Error).message } }, { reference, digest })
                    assert.match(error, /immutable same-origin/)
                }
                assert.equal(script_requests - before, 1, "Rejected references must not issue a script request")
            } finally { await page.close() }
        }
    } finally { await browser?.close(); server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())) }
})
