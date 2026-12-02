/* Explicit local PCM capture. The bounded queue stops a recorder whose page stops consuming it. */
import { spawn, type ChildProcessByStdio } from "node:child_process"
import type { Readable } from "node:stream"
import { randomUUID } from "node:crypto"
import type { Native_Audio_Start, Native_Audio_Chunk } from "../../../shared/host/desktop.ts"
import { command } from "../wm/command.ts"
export type Audio_Process = ChildProcessByStdio<null, Readable, Readable>
type Open = (file: string, args: string[]) => Audio_Process
type Limits = { buffer_bytes: number, start_ms: number, idle_ms: number, life_ms: number, read_ms: number }
type Session = { id: string, child: Audio_Process, buffer: Buffer, ended: boolean, reading: boolean, error?: string, stderr: string, wake?: () => void, ready(error?: Error): void, startup?: NodeJS.Timeout, idle?: NodeJS.Timeout, life?: NodeJS.Timeout, kill?: NodeJS.Timeout }
export class Native_Audio {
    private session?: Session
    private open: Open
    private limits: Limits
    private inspect: () => Promise<string>
    private help?: Promise<string>
    private starting = false
    private generation = 0
    private retiring = new Set<Audio_Process>()
    constructor(open: Open = (file, args) => spawn(file, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true }), limits: Partial<Limits> = {}, inspect = () => command("pw-cat", ["--help"])) {
        this.open = open
        this.inspect = inspect
        this.limits = { buffer_bytes: 512 * 1024, start_ms: 4000, idle_ms: 15000, life_ms: 5 * 60 * 1000, read_ms: 1000, ...limits }
    }
    async start(source: "system" | "microphone"): Promise<Native_Audio_Start> {
        if (source !== "system" && source !== "microphone") throw new Error("Choose system output or microphone")
        if (this.starting || this.session && !this.session.ended) throw new Error("An audio recording is already active")
        if (this.retiring.size >= 2) throw new Error("The previous audio recorder is still stopping")
        this.dispose()
        const generation = this.generation; this.starting = true
        try {
            const help = await (this.help ??= this.inspect().catch(() => { this.help = undefined; throw new Error("Install PipeWire's pw-cat to capture native audio") }))
            if (generation !== this.generation) throw new Error("Audio capture stopped")
            // Older pw-cat streams raw samples by default; newer versions select raw mode explicitly.
            return await this.capture(source, /\s--raw(?:\s|,|$)/.test(help))
        } finally { this.starting = false }
    }
    private async capture(source: "system" | "microphone", raw: boolean): Promise<Native_Audio_Start> {
        const args = ["--record", ...(raw ? ["--raw"] : []), "--format=s16", "--rate=48000", "--channels=2", "--latency=50ms", "--properties", JSON.stringify({ "stream.capture.sink": source === "system", "media.name": "JAZU native recording" }), "-"]
        const child = this.open("pw-cat", args)
        let resolve!: () => void, reject!: (error: Error) => void, settled = false
        const ready = new Promise<void>((yes, no) => { resolve = yes; reject = no })
        const session: Session = { id: randomUUID(), child, buffer: Buffer.alloc(0), ended: false, reading: false, stderr: "", ready: error => { if (settled) return; settled = true; clearTimeout(session.startup); error ? reject(error) : resolve() } }
        this.session = session
        session.startup = setTimeout(() => this.finish(session, "Audio capture did not start; check the selected PipeWire source"), this.limits.start_ms); session.startup.unref()
        session.life = setTimeout(() => this.finish(session, "The five-minute recording limit was reached"), this.limits.life_ms); session.life.unref()
        this.touch(session)
        child.stdout.on("data", (bytes: Buffer) => {
            if (session.ended) return
            if (session.buffer.length + bytes.length > this.limits.buffer_bytes) { this.finish(session, "Audio capture stopped because the reader fell behind"); return }
            session.buffer = Buffer.concat([session.buffer, bytes])
            if (session.buffer.length >= 4) { session.ready(); session.wake?.() }
        })
        child.stderr.on("data", bytes => { session.stderr = (session.stderr + String(bytes)).slice(-2048) })
        child.once("error", error => this.finish(session, (error as NodeJS.ErrnoException).code === "ENOENT" ? "Install PipeWire's pw-cat to capture native audio" : "Native audio capture could not start"))
        child.once("exit", () => clearTimeout(session.kill))
        child.once("close", code => {
            this.retiring.delete(child)
            clearTimeout(session.kill)
            if (!session.ended) this.finish(session, code === 0 ? undefined : session.stderr.trim() || "PipeWire audio capture ended unexpectedly")
        })
        try { await ready }
        catch (error) { if (this.session === session) this.dispose(); throw error }
        return { id: session.id, source, sample_rate: 48000, channels: 2, sample_format: "s16le" }
    }
    private touch(session: Session): void {
        clearTimeout(session.idle)
        if (!session.ended) { session.idle = setTimeout(() => this.finish(session, "Audio capture stopped after the page stopped reading"), this.limits.idle_ms); session.idle.unref() }
    }
    private finish(session: Session, error?: string): void {
        if (session.ended) return
        session.ended = true; session.error = error
        clearTimeout(session.startup); clearTimeout(session.idle); clearTimeout(session.life)
        session.ready(new Error(error || "Audio capture stopped"))
        if (session.child.exitCode === null && session.child.signalCode === null) {
            this.retiring.add(session.child)
            session.child.kill("SIGTERM")
            session.kill = setTimeout(() => { if (session.child.exitCode === null && session.child.signalCode === null) session.child.kill("SIGKILL") }, 500); session.kill.unref()
        }
        session.wake?.()
    }
    private current(id: string): Session {
        const session = this.session
        if (!session || session.id !== id) throw new Error("Audio capture is no longer available")
        return session
    }
    async read(id: string): Promise<Native_Audio_Chunk> {
        const session = this.current(id)
        if (session.reading) throw new Error("An audio read is already pending")
        session.reading = true; this.touch(session)
        try {
            if (session.buffer.length < 4 && !session.ended) await new Promise<void>(resolve => {
                const finish = () => { clearTimeout(timer); if (session.wake === finish) session.wake = undefined; resolve() }
                const timer = setTimeout(finish, this.limits.read_ms); timer.unref(); session.wake = finish
            })
            this.current(id)
            const bytes = Math.min(128 * 1024, session.buffer.length - session.buffer.length % 4)
            const data = session.buffer.subarray(0, bytes).toString("base64")
            session.buffer = Buffer.from(session.buffer.subarray(bytes))
            const ended = session.ended && session.buffer.length < 4
            if (ended) { session.buffer.fill(0); session.buffer = Buffer.alloc(0) }
            return { id, data, ended, ...(session.error ? { error: session.error } : {}) }
        } finally { session.reading = false }
    }
    stop(id?: string): void {
        if (!id && !this.session) { this.generation++; return }
        const session = id ? this.current(id) : this.session!
        this.finish(session)
    }
    dispose(): void {
        this.generation++
        if (!this.session) return
        const session = this.session
        this.finish(session)
        session.buffer.fill(0); session.buffer = Buffer.alloc(0); this.session = undefined
    }
}
