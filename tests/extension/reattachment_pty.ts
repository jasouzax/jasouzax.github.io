import vm from "node:vm"
import assert from "node:assert/strict"
import { spawn, type ChildProcess } from "node:child_process"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname, resolve, basename } from "node:path"
import { Frame_Reader, encode_frame } from "../../shared/host/frame.ts"

export async function validate_native_reload(worker: string, host_entry: string): Promise<void> {
    const cwd = mkdtempSync(join(tmpdir(), "jazu-host-reload-")), children: ChildProcess[] = []
    const event = () => { const handlers: ((...args: any[]) => any)[] = []; return { addListener: (h: (...args: any[]) => any) => handlers.push(h), emit: async (...args: any[]) => { for (const h of handlers) await h(...args) } } }
    const onConnect = event(), onRemoved = event()
    const chrome = { tabs: { onRemoved }, runtime: { onConnect, getURL: (value: string) => value, getManifest: () => ({ version: "test" }), connectNative: () => {
        const child = spawn(process.execPath, [host_entry], { env: { ...process.env, JAZU_HOST_SHELL: "/bin/sh", JAZU_HOST_CWD: cwd }, stdio: ["pipe", "pipe", "pipe"] })
        children.push(child)
        const onMessage = event(), onDisconnect = event(), reader = new Frame_Reader()
        child.stdout!.on("data", chunk => { for (const message of reader.push(chunk)) void onMessage.emit(message) })
        child.on("close", () => void onDisconnect.emit())
        return { onMessage, onDisconnect, postMessage: (message: any) => child.stdin!.write(encode_frame(message)), disconnect: () => child.stdin!.end() }
    } } }
    vm.runInNewContext(worker, { chrome, fetch: async () => ({ json: async () => ["http://localhost:8080"] }), setTimeout, clearTimeout })
    const page = () => {
        const messages: any[] = [], onMessage = event(), onDisconnect = event()
        void onConnect.emit({ name: "jazu-desk", sender: { tab: { id: 1 }, origin: "http://localhost:8080", frameId: 0 }, onMessage, onDisconnect, postMessage: (message: any) => messages.push(message) })
        return { messages, send: (message: any) => onMessage.emit(message), disconnect: () => onDisconnect.emit() }
    }
    const until = async (check: () => boolean, label: string) => { for (let i = 0; i < 400; i++) { if (check()) return; await new Promise(resolve => setTimeout(resolve, 20)) } throw Error(`${label} timed out`) }
    const output = (p: ReturnType<typeof page>) => p.messages.filter(m => m.type === "output").map(m => Buffer.from(m.data, "base64").toString("utf8")).join("")
    const input = (p: ReturnType<typeof page>, value: string) => p.send({ type: "input", id: 1, data: Buffer.from(value).toString("base64") })
    try {
        const first = page(); await first.send({ type: "hello" })
        await until(() => first.messages.some(m => m.type === "host_ready"), "native ready")
        await first.send({ type: "open", id: 1, cols: 80, rows: 24 })
        await until(() => first.messages.some(m => m.type === "opened"), "shell open")
        await input(first, "RELOAD_VALUE=42; printf 'PID:%s\\n' $$\n")
        await until(() => /PID:[0-9]+/.test(output(first)), "shell pid")
        const pid = output(first).match(/PID:([0-9]+)/)![1]
        await first.disconnect()
        const next = page(); await next.send({ type: "hello" })
        await until(() => next.messages.some(m => m.type === "host_ready"), "reattach ready")
        assert.equal(children.length, 1)
        assert.deepEqual(Array.from(next.messages.find(m => m.type === "host_ready").sessions), [1])
        await next.send({ type: "resume", id: 1 })
        await input(next, "printf 'RESTORED:%s:%s\\n' \"$RELOAD_VALUE\" \"$$\"\n")
        await until(() => output(next).includes(`RESTORED:42:${pid}`), "retained shell state")
        assert.ok(output(next).includes(`PID:${pid}`))
        await input(next, "exit 7\n")
        await until(() => next.messages.some(m => m.type === "exit" && m.code === 7), "retained shell exit")
        await onRemoved.emit(1)
        await until(() => children[0].exitCode !== null, "host close")
    } finally {
        await onRemoved.emit(1)
        for (const child of children) if (child.exitCode === null) child.kill("SIGKILL")
        assert.equal(dirname(resolve(cwd)), resolve(tmpdir()))
        assert.ok(basename(cwd).startsWith("jazu-host-reload-"))
        rmSync(cwd, { recursive: true, force: true })
    }
}
