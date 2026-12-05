import { test } from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { readFile } from "node:fs/promises"
import { build } from "esbuild"

test("root IPC rejects unauthenticated renderer messages before invoking device operations", async () => {
    const key = Symbol.for("jazu:test:root-ipc"), ipc = new EventEmitter()
    let signed_in = false, unavailable = false, devices = 0, spawns = 0, lookups = 0
    const state = { ipc, spawn() { spawns++; throw new Error("Unexpected shell spawn") }, desktop: async () => { devices++; return { ok: true } } }
    ;(globalThis as any)[key] = state
    const bundle = await build({
        stdin: { contents: 'export { attach_host } from "./src/gui/host/ipc.ts"', resolveDir: process.cwd() },
        bundle: true, write: false, platform: "node", format: "esm",
        define: { "process.versions.electron": '"test"', "process.geteuid": "root_uid" },
        plugins: [{ name: "fake-native-boundary", setup(build) {
            build.onResolve({ filter: /^(electron|node:child_process)$/ }, args => ({ path: args.path, namespace: "native-test" }))
            build.onResolve({ filter: /^\.\/desktop\.ts$/ }, () => ({ path: "desktop", namespace: "native-test" }))
            build.onLoad({ filter: /.*/, namespace: "native-test" }, args => ({ contents: `const state = globalThis[Symbol.for("jazu:test:root-ipc")]; ${args.path === "electron" ? "export const ipcMain = state.ipc" : args.path === "desktop" ? "export const desktop_service = () => state.desktop" : "export const spawn = state.spawn"}` }))
            build.onLoad({ filter: /src[\\/]gui[\\/]host[\\/]ipc\.ts$/ }, async args => ({ contents: "const root_uid = () => 0;\n" + await readFile(args.path, "utf8"), loader: "ts" }))
        } }],
    })
    const { attach_host } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"))
    const window = new EventEmitter() as any, contents = new EventEmitter() as any, frame = { url: "https://localhost/desk" }
    contents.mainFrame = frame
    contents.session = { fetch: async () => { lookups++; return unavailable ? new Response(null, { status: 503 }) : Response.json({ host_login: true, user: signed_in ? { role: "owner" } : null }) } }
    window.webContents = contents; window.isDestroyed = () => false
    const request = (message: unknown) => new Promise<any>(resolve => {
        contents.send = (_channel: string, reply: unknown) => resolve(reply)
        ipc.emit("jazu-host", { sender: contents, senderFrame: frame }, message)
    })
    try {
        attach_host(window, "https://localhost", ".cache/gui")
        assert.equal((await request({ type: "hello" })).type, "host_error")
        assert.equal((await request({ type: "desktop", id: 1, request: { op: "info" } })).error.code, "EACCES")
        assert.equal(devices, 0); assert.equal(spawns, 0)
        signed_in = true
        assert.deepEqual((await request({ type: "desktop", id: 2, request: { op: "info" } })).result, { ok: true })
        assert.equal(devices, 1)
        signed_in = false
        assert.equal((await request({ type: "desktop", id: 3, request: { op: "info" } })).error.code, "EACCES")
        signed_in = true; unavailable = true
        assert.equal((await request({ type: "desktop", id: 4, request: { op: "info" } })).error.code, "EACCES")
        assert.equal(devices, 1); assert.equal(spawns, 0); assert.equal(lookups, 5)
    } finally { window.emit("closed"); delete (globalThis as any)[key] }
})
