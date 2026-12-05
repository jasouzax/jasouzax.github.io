/* Exercise the generated response policy in Chromium, including real blocked requests. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { createServer } from "node:http"
import { once } from "node:events"
import { createHash } from "node:crypto"
import { chromium } from "@playwright/test"
import { headers_file } from "../../../engine/routes/_headers.tsx"

test("Chromium accepts the hashed boot and WASM while blocking injected scripts and external document actions", { timeout: 60000 }, async () => {
    let requests = 0
    const external = createServer((_request, response) => { requests++; response.end("external fixture") })
    external.listen(0, "127.0.0.1"); await once(external, "listening")
    const target = `http://127.0.0.1:${(external.address() as { port: number }).port}`
    const boot = `window.booted=true;window.violations=[];document.addEventListener('securitypolicyviolation',e=>window.violations.push(e.effectiveDirective));window.wasmReady=WebAssembly.compile(new Uint8Array([0,97,115,109,1,0,0,0])).then(()=>true);`
    const policy = headers_file([createHash("sha256").update(boot).digest("base64")]).match(/Content-Security-Policy: ([^\n]+)/)![1]
    const server = createServer((_request, response) => {
        response.writeHead(200, { "content-type": "text/html", "content-security-policy": policy })
        response.end(`<!doctype html><script>${boot}</script><base href="${target}/"><script>window.injected=true</script><object data="${target}/object"></object><button id="event" onclick="window.injected=true">Event</button><form action="${target}/form" method="post"><button id="submit">Submit</button></form>`)
    })
    server.listen(0, "127.0.0.1"); await once(server, "listening")
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
        browser = await chromium.launch({ headless: true })
        const page = await browser.newPage()
        const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`
        await page.goto(origin, { waitUntil: "domcontentloaded" })
        await page.click("#event", { timeout: 5000 }); await page.click("#submit", { timeout: 5000, noWaitAfter: true })
        await page.waitForFunction(() => ["script-src-elem", "script-src-attr", "base-uri", "object-src", "form-action"].every(name => (window as any).violations.includes(name)), undefined, { timeout: 5000 }).catch(async error => { throw new Error(`Missing CSP violation: ${JSON.stringify(await page.evaluate(() => (window as any).violations))}`, { cause: error }) })
        assert.equal(await page.evaluate(() => (window as any).booted), true)
        assert.equal(await page.evaluate(() => (window as any).wasmReady), true)
        assert.equal(await page.evaluate(() => (window as any).injected), undefined)
        assert.equal(await page.evaluate(() => document.baseURI), origin + "/")
        assert.equal(requests, 0, "Forbidden objects and form bodies must never reach the other origin")
    } finally {
        await browser?.close()
        for (const listener of [server, external]) { listener.closeAllConnections(); await new Promise<void>(resolve => listener.close(() => resolve())) }
    }
})
