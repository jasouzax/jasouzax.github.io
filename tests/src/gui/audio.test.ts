import { test } from "node:test"
import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { PassThrough } from "node:stream"
import { setTimeout } from "node:timers/promises"
import { Native_Audio, type Audio_Process } from "../../../src/gui/io/audio.ts"
import { parse_desktop_request } from "../../../shared/host/desktop.ts"
function fixture(limits = {}) {
    const children: any[] = [], calls: [string, string[]][] = [], kills: string[] = []
    const audio = new Native_Audio((file, args) => {
        calls.push([file, args])
        const child: any = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.exitCode = null; child.signalCode = null
        child.kill = (signal: string) => { kills.push(signal); child.signalCode = signal; queueMicrotask(() => { child.emit("exit", null, signal); child.emit("close", null, signal) }); return true }
        children.push(child); return child as Audio_Process
    }, limits, async () => "  --raw    RAW mode")
    const start = async (source: "system" | "microphone" = "system") => { const ready = audio.start(source); await new Promise(resolve => setImmediate(resolve)); children.at(-1).stdout.write(Buffer.from([1, 2, 3, 4])); return ready }
    return { audio, children, calls, kills, start }
}
test("native audio selects an explicit source and preserves PCM frame boundaries across IPC reads", async () => {
    const f = fixture()
    try {
        const session = await f.start(), child = f.children[0]
        assert.equal(f.calls[0][0], "pw-cat")
        assert(f.calls[0][1].includes("--raw"))
        assert.equal(JSON.parse(f.calls[0][1][f.calls[0][1].indexOf("--properties") + 1])["stream.capture.sink"], true)
        assert.equal(session.sample_rate, 48000); assert.equal(session.channels, 2)
        assert.deepEqual(Buffer.from((await f.audio.read(session.id)).data, "base64"), Buffer.from([1, 2, 3, 4]))
        const reading = f.audio.read(session.id)
        await assert.rejects(f.audio.read(session.id), /already pending/)
        child.stdout.write(Buffer.from([5, 6])); child.stdout.write(Buffer.from([7, 8]))
        assert.deepEqual(Buffer.from((await reading).data, "base64"), Buffer.from([5, 6, 7, 8]))
        f.audio.stop(session.id); assert.equal((await f.audio.read(session.id)).ended, true)
        assert.deepEqual(f.kills, ["SIGTERM"])
        const next = await f.start("microphone")
        assert.equal(JSON.parse(f.calls[1][1][f.calls[1][1].indexOf("--properties") + 1])["stream.capture.sink"], false)
        await assert.rejects(f.audio.read(session.id), /no longer available/)
        await assert.rejects(f.audio.start("system"), /already active/)
        f.audio.stop(next.id)
    } finally { f.audio.dispose() }
})
test("a slow audio reader stops the process and retains the bounded partial recording", async () => {
    const f = fixture({ buffer_bytes: 16 })
    try {
        const session = await f.start()
        f.children[0].stdout.write(Buffer.alloc(20))
        const chunk = await f.audio.read(session.id)
        assert.equal(chunk.ended, true); assert.match(chunk.error!, /fell behind/)
        assert.equal(Buffer.from(chunk.data, "base64").length, 4); assert.deepEqual(f.kills, ["SIGTERM"])
    } finally { f.audio.dispose() }
})
test("disposing capture releases pending reads and missing or idle sources end the recorder", async () => {
    const f = fixture({ idle_ms: 20 })
    const session = await f.start(); await f.audio.read(session.id)
    const reading = f.audio.read(session.id); f.audio.dispose()
    await assert.rejects(reading, /no longer available/)
    const missing = f.audio.start("system")
    await new Promise(resolve => setImmediate(resolve))
    f.children.at(-1).emit("error", Object.assign(new Error("missing"), { code: "ENOENT" }))
    await assert.rejects(missing, /Install PipeWire/)
    const idle = await f.start()
    await setTimeout(35)
    assert.match((await f.audio.read(idle.id)).error!, /stopped reading/)
    f.audio.dispose()
})
test("audio RPC accepts only the declared sources and bounded session identifiers", () => {
    for (const value of [{ op: "audio_start", source: "auto" }, { op: "audio_read", id: "../secret" }, { op: "audio_stop", id: 1 }]) assert.throws(() => parse_desktop_request(value))
    assert.deepEqual(parse_desktop_request({ op: "audio_stop" }), { op: "audio_stop" })
})

test("stopping during capability discovery prevents any recorder from starting", async () => {
    let inspect!: (value: string) => void, opened = false
    const help = new Promise<string>(resolve => { inspect = resolve })
    const audio = new Native_Audio(() => { opened = true; throw new Error("must not spawn") }, {}, () => help)
    const pending = audio.start("system")
    audio.stop(); inspect("  --raw RAW mode")
    await assert.rejects(pending, /stopped/)
    assert.equal(opened, false)
})

