/* One outbound producer socket per release. Channel changes trigger policy-checked reads; idle streams do no work. */
import WebSocket from "ws"
import { randomBytes, randomUUID } from "node:crypto"
import { sign_origin } from "../../../shared/sign.ts"
import type { Api_Call, Api_Result } from "../../../shared/api/types.ts"
import type { Api_Streams } from "./streams.ts"

type Socket = { bufferedAmount: number, readyState: number, send(text: string): void, close(): void, on(event: string, handler: (...args: any[]) => void): unknown, off(event: string, handler: (...args: any[]) => void): unknown }
type Watch = { call: Api_Call, cursor: string, attached: boolean, reading: boolean, dirty: boolean, pending: number, sending: Promise<void>, close(): void }
type Open = (url: string, headers: Record<string, string>) => Socket
type Delivery = { type: "events", caps: string[], events: unknown[], cursor: string, closed: boolean }
export class Api_Relay {
    readonly id = randomBytes(32).toString("hex")
    private socket?: Socket
    private connecting?: Promise<void>
    private watches = new Map<string, Watch>()
    private deliveries = new Map<string, Delivery>()
    private scheduled = false
    private streams: Api_Streams
    private dispatch: (call: Api_Call) => Promise<Api_Result>
    private api: string
    private version: number
    private origin: string
    private secret: string
    private open: Open
    constructor(streams: Api_Streams, dispatch: (call: Api_Call) => Promise<Api_Result>, api: string, version: number, origin: string, secret: string, open: Open = (url, headers) => new WebSocket(url, { headers, maxPayload: 65536, handshakeTimeout: 10000 })) {
        this.streams = streams; this.dispatch = dispatch; this.api = api; this.version = version; this.origin = origin; this.secret = secret; this.open = open
    }
    private connect(): Promise<void> {
        if (this.socket?.readyState === 1) return Promise.resolve()
        if (this.connecting) return this.connecting
        this.connecting = (async () => {
            const previous = this.socket
            if (previous?.readyState === 2) await new Promise<void>((resolve, reject) => {
                const finish = () => { clearTimeout(timer); previous.off("close", finish); resolve() }
                const timer = setTimeout(() => { previous.off("close", finish); reject(Error("Live relay is still closing; reconnect")) }, 2000); timer.unref()
                previous.on("close", finish)
                if (previous.readyState === 3) finish()
            })
            const url = new URL(this.origin)
            if (url.origin !== this.origin || url.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) throw Error("Invalid live relay origin")
            url.pathname = `/api/_/live/${this.api}/v${this.version}/${this.id}`
            const headers = Object.fromEntries(await sign_origin(new Request(url), this.secret, "api-live-producer"))
            const socket = this.open(url.href.replace(/^http/, "ws"), headers); this.socket = socket
            await new Promise<void>((resolve, reject) => {
                let opened = false
                const timer = setTimeout(() => { socket.close(); reject(Error("Live relay unavailable")) }, 10000); timer.unref()
                socket.on("open", () => { opened = true; clearTimeout(timer); resolve() })
                socket.on("message", (data, binary) => { if (!binary) this.message(String(data)) })
                const lost = () => { clearTimeout(timer); if (!opened) reject(Error("Live relay unavailable")); if (this.socket === socket) { this.socket = undefined; for (const watch of [...this.watches.values()]) watch.close() } }
                socket.on("close", lost); socket.on("error", lost)
            })
        })().finally(() => { this.connecting = undefined })
        return this.connecting
    }
    async watch(call: Api_Call, stream: NonNullable<Api_Result["stream"]>): Promise<NonNullable<Api_Result["stream"]>> {
        await this.connect()
        const watch: Watch = { call: structuredClone(call), cursor: stream.cursor, attached: false, reading: false, dirty: false, pending: 0, sending: Promise.resolve(), close: () => this.streams.drop(stream.id) }
        const observer = this.streams.observe(stream.id, () => { watch.dirty = true; void this.flush(stream.id, watch) }, () => {
            this.watches.delete(stream.id)
            for (const [key, delivery] of this.deliveries) { delivery.caps = delivery.caps.filter(cap => cap !== stream.id); if (!delivery.caps.length) this.deliveries.delete(key) }
            this.send({ type: "closed", cap: stream.id })
            if (!this.watches.size) this.socket?.close()
        })
        this.watches.set(stream.id, watch)
        return { ...stream, relay: this.id, expires_at: observer.expires }
    }
    private send(value: unknown): boolean {
        const socket = this.socket
        if (!socket || socket.readyState !== 1) return false
        if (socket.bufferedAmount > 512 * 1024) { socket.close(); return false }
        try { socket.send(JSON.stringify(value)); return true } catch { socket.close(); return false }
    }
    private call(cap: string, watch: Watch, action: "read" | "send" | "close", data?: unknown): Promise<Api_Result> {
        return this.dispatch({ ...watch.call, request_id: randomUUID(), stream: { id: cap, action, cursor: watch.cursor, ...(data === undefined ? {} : { data }) } })
    }
    private deliver(cap: string, batch: { events: unknown[], cursor: string, closed: boolean }): boolean {
        const key = JSON.stringify(batch), existing = this.deliveries.get(key)
        if (existing) existing.caps.push(cap)
        else this.deliveries.set(key, { type: "events", caps: [cap], ...batch })
        if (batch.closed) return this.send_deliveries()
        if (!this.scheduled) { this.scheduled = true; queueMicrotask(() => { this.scheduled = false; this.send_deliveries() }) }
        return true
    }
    private send_deliveries(): boolean {
        const deliveries = [...this.deliveries.values()]; this.deliveries.clear()
        for (const delivery of deliveries) if (!this.send(delivery)) { for (const cap of delivery.caps) this.watches.get(cap)?.close(); return false }
        return true
    }
    private async flush(cap: string, watch: Watch): Promise<void> {
        if (!watch.attached || watch.reading || !this.watches.has(cap)) return
        watch.reading = true
        try {
            do {
                watch.dirty = false
                const result = await this.call(cap, watch, "read"), batch = (result.body as any)?.data
                if (result.status !== 200 || !batch || !Array.isArray(batch.events)) { watch.close(); return }
                watch.cursor = batch.cursor
                if (batch.events.length || batch.closed) {
                    if (!this.deliver(cap, batch)) { watch.close(); return }
                }
                if (batch.closed) { watch.close(); return }
                if (batch.events.length === 16) watch.dirty = true
            } while (watch.dirty && this.watches.has(cap))
        } catch { watch.close() }
        finally { watch.reading = false }
    }
    private message(text: string): void {
        if (Buffer.byteLength(text) > 65536) { this.socket?.close(); return }
        let message: any
        try { message = JSON.parse(text) } catch { this.socket?.close(); return }
        const watch = this.watches.get(message?.cap)
        if (!watch) { if (typeof message?.cap === "string") this.send({ type: "closed", cap: message.cap }); return }
        if (message.type === "attach") {
            if (watch.attached || typeof message.cursor !== "string") { watch.close(); return }
            watch.attached = true; watch.cursor = message.cursor; watch.dirty = true; void this.flush(message.cap, watch)
        } else if (message.type === "close") watch.close()
        else if (message.type === "send" && watch.attached) {
            if (++watch.pending > 4) { watch.close(); return }
            watch.sending = watch.sending.then(async () => { try { if (this.watches.has(message.cap) && (await this.call(message.cap, watch, "send", message.data)).status !== 200) watch.close() } catch { watch.close() } finally { watch.pending-- } })
        } else watch.close()
    }
    close(): void { for (const watch of [...this.watches.values()]) watch.close(); this.socket?.close() }
}
