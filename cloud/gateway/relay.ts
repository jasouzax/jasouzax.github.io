/* Hibernating transport only. Capabilities and service credentials remain in the API child. */
import { api_error, verify_origin } from "../security/headers.ts"
import { read_session_hash } from "../api/auth.ts"
import type { Work_Env } from "../api/work.ts"
import type { Api_Event } from "../../shared/api/types.ts"

type Attachment = { kind: "producer" } | { kind: "subscriber", cap: string, expires: number, transport: "sse" | "websocket", session?: string, subject?: string }
type Socket = WebSocket & { serializeAttachment(value: unknown): void, deserializeAttachment(): Attachment }
type State = { acceptWebSocket(socket: WebSocket, tags?: string[]): void, getWebSockets(tag?: string): Socket[], storage: { get<T>(key: string): Promise<T | undefined>, put(key: string, value: unknown): Promise<void>, setAlarm(at: number): Promise<void> } }
type Deps = { pair?: () => [WebSocket, WebSocket], upgrade?: (client: WebSocket) => Response, now?: () => number }
const capability = /^[A-Za-z0-9_-]{43}$/, cursor = /^[a-f0-9]{24}:\d{1,16}$/
const bytes = (value: string) => new TextEncoder().encode(value).length
export function relay_events(value: any): value is { type: "events", caps: string[], cursor: string, events: Api_Event[], closed: boolean } {
    return value?.type === "events" && Array.isArray(value.caps) && value.caps.length > 0 && value.caps.length <= 128 && value.caps.every((cap: unknown) => typeof cap === "string" && capability.test(cap)) && new Set(value.caps).size === value.caps.length && cursor.test(value.cursor) && typeof value.closed === "boolean" && Array.isArray(value.events) && value.events.length <= 16 && value.events.every((event: any) => event && cursor.test(event.id) && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(event.event) && JSON.stringify(event.data) !== undefined && bytes(JSON.stringify(event.data)) <= 16384)
}
export class Api_Live {
    private pending = new Map<Socket, number>()
    private sending = new Map<Socket, Promise<void>>()
    constructor(private ctx: State, private env: Work_Env & { ORIGIN_HMAC_SECRET?: string }, private deps: Deps = {}) {}
    private now(): number { return this.deps.now?.() ?? Date.now() }
    private producer(): Socket | undefined { return this.ctx.getWebSockets("producer").find(socket => socket.readyState === 1) }
    private send(socket: Socket, value: unknown): boolean {
        try { if (socket.readyState !== 1 || socket.bufferedAmount > 256 * 1024) throw Error(); socket.send(JSON.stringify(value)); return true }
        catch { this.close(socket, 1013); return false }
    }
    private close(socket: Socket, code = 1000): void { try { socket.close(code, "Reconnect to the API"); } catch {} }
    private async authorized(attachment: Attachment): Promise<boolean> {
        if (attachment.kind !== "subscriber" || attachment.expires <= this.now()) return false
        if (!attachment.session) return !attachment.subject
        const session = await read_session_hash(attachment.session, this.env, "")
        return session?.role === "owner" && !session.passkey_pending && session.subject === attachment.subject
    }
    async fetch(request: Request): Promise<Response> {
        const path = new URL(request.url).pathname
        if (path === "/release" && request.method === "POST" && request.headers.get("x-jazu-live-role") === "subscriber") {
            const cap = request.headers.get("x-jazu-capability") ?? ""
            if (!capability.test(cap)) return api_error("invalid_request", "Invalid live capability", 400)
            if (this.producer()) this.send(this.producer()!, { type: "close", cap })
            for (const socket of this.ctx.getWebSockets(`cap:${cap}`)) this.close(socket)
            return new Response(null, { status: 204 })
        }
        if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") return api_error("invalid_transport", "Use a WebSocket upgrade", 400)
        let attachment: Attachment, tags: string[], attach: unknown
        if (/^\/api\/_\/live\/[a-z0-9-]+\/v[1-9][0-9]{0,3}\/[a-f0-9]{64}$/.test(path)) {
            if (!this.env.ORIGIN_HMAC_SECRET || request.headers.get("x-jazu-client") !== "api-live-producer") return api_error("forbidden", "Signed producer required", 403)
            const seen = new Map<string, number>(Object.entries(await this.ctx.storage.get<Record<string, number>>("nonces") ?? {}))
            if (!await verify_origin(request, this.env.ORIGIN_HMAC_SECRET, seen, this.now())) return api_error("forbidden", "Invalid producer signature", 403)
            if (seen.size > 128) return api_error("busy", "Producer retry limit reached", 429)
            await this.ctx.storage.put("nonces", Object.fromEntries(seen))
            if (this.producer()) return api_error("conflict", "Release already connected", 409)
            attachment = { kind: "producer" }; tags = ["producer"]
        } else if (path === "/subscribe" && request.headers.get("x-jazu-live-role") === "subscriber") {
            try {
                const value = JSON.parse(request.headers.get("x-jazu-live") ?? "")
                if (!capability.test(value.cap) || !cursor.test(value.cursor) || !["sse", "websocket"].includes(value.transport) || !Number.isSafeInteger(value.expires) || value.expires <= this.now() || value.expires > this.now() + 15 * 60000 || value.session && !/^[a-f0-9]{64}$/.test(value.session) || value.subject && (typeof value.subject !== "string" || value.subject.length > 255)) throw Error()
                attachment = { kind: "subscriber", cap: value.cap, transport: value.transport, expires: value.expires, ...(value.session ? { session: value.session, subject: value.subject } : {}) }
                if (!await this.authorized(attachment)) return api_error("forbidden", "Session expired", 403)
                if (!this.producer()) return api_error("api_offline", "Live producer unavailable", 503)
                if (this.ctx.getWebSockets("subscriber").length >= 128 || this.ctx.getWebSockets(`cap:${value.cap}`).length) return api_error("busy", "Stream capability already attached or capacity reached", 409)
                tags = ["subscriber", `cap:${value.cap}`]; attach = { type: "attach", cap: value.cap, cursor: value.cursor }
            } catch { return api_error("invalid_request", "Invalid live capability", 400) }
        } else return api_error("not_found", "Unknown live route", 404)
        const pair = this.deps.pair?.() ?? Object.values(new (globalThis as any).WebSocketPair()) as [WebSocket, WebSocket]
        const [client, server] = pair
        this.ctx.acceptWebSocket(server, tags); (server as Socket).serializeAttachment(attachment)
        if (attach) {
            if (!this.send(this.producer()!, attach)) this.close(server as Socket, 1011)
            const expires = this.ctx.getWebSockets("subscriber").map(socket => socket.deserializeAttachment()).filter((value): value is Extract<Attachment, { kind: "subscriber" }> => value.kind === "subscriber").map(value => value.expires)
            await this.ctx.storage.setAlarm(Math.min(...expires))
        }
        return this.deps.upgrade?.(client) ?? new Response(null, { status: 101, webSocket: client } as ResponseInit)
    }
    async webSocketMessage(socket: Socket, raw: string | ArrayBuffer): Promise<void> {
        if (typeof raw !== "string" || bytes(raw) > 300000) { this.close(socket, 1009); return }
        let value: any
        try { value = JSON.parse(raw) } catch { this.close(socket, 1007); return }
        const attachment = socket.deserializeAttachment()
        if (attachment.kind === "producer") {
            if (!(relay_events(value) || value?.type === "closed" && capability.test(value.cap))) { this.close(socket, 1007); return }
            for (const cap of value.type === "closed" ? [value.cap] : value.caps) for (const subscriber of this.ctx.getWebSockets(`cap:${cap}`)) {
                if (!await this.authorized(subscriber.deserializeAttachment())) { this.close(subscriber, 1008); continue }
                if (value.type === "closed") { this.close(subscriber, 1008); continue }
                for (const event of value.events) if (!this.send(subscriber, event)) break
                if (value.closed) this.close(subscriber)
            }
            return
        }
        if (bytes(raw) > 16384 || attachment.transport !== "websocket" || (this.pending.get(socket) ?? 0) >= 4) { this.close(socket, 1009); return }
        this.pending.set(socket, (this.pending.get(socket) ?? 0) + 1)
        const previous = this.sending.get(socket) ?? Promise.resolve()
        const next = previous.then(async () => {
            if (!await this.authorized(attachment) || !this.producer()) { this.close(socket, 1008); return }
            this.send(this.producer()!, { type: "send", cap: attachment.cap, data: value })
        }).catch(() => this.close(socket, 1011)).finally(() => {
            this.pending.set(socket, (this.pending.get(socket) ?? 1) - 1)
            if (this.sending.get(socket) === next) { this.sending.delete(socket); this.pending.delete(socket) }
        })
        this.sending.set(socket, next); await next
    }
    webSocketClose(socket: Socket): void {
        this.pending.delete(socket); this.sending.delete(socket)
        const attachment = socket.deserializeAttachment()
        if (attachment.kind === "producer") {
            if (!this.producer()) for (const client of this.ctx.getWebSockets("subscriber")) this.close(client, 1011)
        } else if (this.producer()) this.send(this.producer()!, { type: "close", cap: attachment.cap })
        this.close(socket)
    }
    webSocketError(socket: Socket): void { this.webSocketClose(socket) }
    async alarm(): Promise<void> {
        const remaining: number[] = []
        for (const socket of this.ctx.getWebSockets("subscriber")) {
            const attachment = socket.deserializeAttachment()
            if (attachment.kind !== "subscriber") continue
            if (attachment.expires <= this.now()) this.close(socket, 1008)
            else remaining.push(attachment.expires)
        }
        if (remaining.length) await this.ctx.storage.setAlarm(Math.min(...remaining))
    }
}
