/* Acceptance for a built host application; pass its directory through JAZU_NATIVE_APP. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { execFile } from "node:child_process"
import { promisify } from "node:util"
import { _electron } from "playwright"
import { pathToFileURL } from "node:url"

const artifact = process.env.JAZU_NATIVE_APP
if (!artifact) throw new Error("Set JAZU_NATIVE_APP to the built application directory")
const executable = join(resolve(artifact), process.platform === "win32" ? "jazu.exe" : "jazu")
const runtime = process.platform === "darwin" ? join(resolve(artifact), "runtime/jazu-runtime.app/Contents") : join(resolve(artifact), "runtime")
const resources = join(runtime, process.platform === "darwin" ? "Resources/app" : "resources/app")
test("native CLI starts without site files, validates arguments and preserves exit status", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-native-cli-"))
    try {
        const result = await promisify(execFile)(executable, ["help"], { cwd: root, windowsHide: true, timeout: 30000 })
        assert.match(result.stdout, /JAZU \d/)
        await assert.rejects(promisify(execFile)(executable, ["--make-wtach"], { cwd: root, windowsHide: true }), (error: any) => error.code === 2 && /make-watch/.test(error.stderr))
        const plan = await promisify(execFile)(executable, ["--plan", "-mw", "-s", ":8080", "-g"], { cwd: root, windowsHide: true })
        assert.equal(JSON.parse(plan.stdout).processes.length, 4)
        assert.deepEqual(readdirSync(root), [])
        const nodes = await promisify(execFile)(executable, ["--plan", "-ng", "staging", "-nu"], { cwd: root, windowsHide: true })
        assert.deepEqual(JSON.parse(nodes.stdout).processes.map((node:{label:string,kind:string})=>[node.label,node.kind]),[["staging:go","task"],["staging:update","task"]])
        assert.deepEqual(readdirSync(root), [])
    } finally { rmSync(root, { recursive: true, force: true }) }
})
test("native Make builds an authored site using only installed code and program artifacts", { timeout: 180000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-native-make-"))
    try {
        mkdirSync(join(root, "content"))
        writeFileSync(join(root, "site settings.json"), JSON.stringify({ base_url: "https://example.com", languages: { en: {} }, default_language: "en", themes: ["basic"], default_theme: "basic" }))
        writeFileSync(join(root, "content/site.xml"), '<page path="/" name="Native Site"><desk/></page><theme name="basic"><style><![CDATA[body{color:black}]]></style></theme>')
        const result = await promisify(execFile)(executable, ["make", "--config", "site settings.json"], { cwd: root, windowsHide: true, timeout: 170000, maxBuffer: 1024 * 1024 })
        assert.match(result.stdout, /built \d+ pages/); assert.match(readFileSync(join(root, "dist/index.html"), "utf8"), /Native Site/)
        assert(existsSync(join(root, "dist/assets/wasm/manifest.json")))
        assert(!existsSync(join(root, "node_modules")))
    } finally { rmSync(root, { recursive: true, force: true }) }
})
test("packaged Electron opens the pinned desktop through the shared bootstrap", { timeout: 30000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-native-gui-")), http = await import("node:http"), events = await import("node:events")
    const server = http.createServer((_request, response) => { response.setHeader("content-type", "text/html"); response.end('<div id="desk">Packaged desktop</div>') })
    let app: Awaited<ReturnType<typeof _electron.launch>> | undefined
    try {
        server.listen(0, "127.0.0.1"); await events.once(server, "listening")
        if(process.platform==="win32")assert(existsSync(join(resources,"shared/host/pty_win.exe")),"native Windows terminal helper is packaged")
        const { build_gui } = await import(pathToFileURL(join(resources,"src/gui/build.ts")).href), directory = await build_gui(root)
        const env: NodeJS.ProcessEnv = { ...process.env, JAZU_GUI_PROCESS: "1", JAZU_GUI_RUNTIME: directory, JAZU_GUI_PROFILE: join(root, "profile"), JAZU_APP_URL: `http://127.0.0.1:${(server.address() as any).port}/desk` }
        delete env.ELECTRON_RUN_AS_NODE; delete env.JAZU_PROCESS_WORKER
        app = await _electron.launch({ executablePath: process.platform === "darwin" ? join(runtime, "MacOS/jazu-runtime") : join(runtime, process.platform === "win32" ? "jazu-runtime.exe" : "jazu-runtime"), args: [join(resources, "src/main.ts"), "--disable-gpu"], env: Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)) })
        const page = await app.firstWindow(); await page.waitForSelector("#desk"); assert.equal(await page.locator("#desk").textContent(), "Packaged desktop")
        assert.equal(await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),true)
    } finally { await app?.close(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }); rmSync(root, { recursive: true, force: true }) }
})
