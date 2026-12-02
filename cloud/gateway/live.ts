/* SSE adapts the hibernating broker's event socket; WebSockets pass through directly. No origin polling. */
import type { Api_Result } from "../../shared/api/types.ts"
import type { worker_env } from "../router/index.ts"
import { api_error } from "../security/headers.ts"
import { relay_events } from "./relay.ts"

type Live_Socket = WebSocket & { accept(): void }
export async function live_response(request: Request, env: worker_env, api: string, version: number, stream: NonNullable<Api_Result["stream"]>, owner: { session: string, subject: string } | undefined, policy: Record<string, string> = {}, keep_alive: (task: Promise<unknown>) => void = () => {}): Promise<Response> {
    if (!env.API_LIVE || !/^[a-f0-9]{64}$/.test(stream.relay ?? "") || !Number.isSafeInteger(stream.expires_at)) return api_error("api_offline", "Live relay is unavailable", 503)
    const name = `/api/_/live/${api}/v${version}/${stream.relay}`
    const broker = env.API_LIVE.get(env.API_LIVE.idFromName(name))
    const release = () => broker.fetch(new Request("https://live/release", { method: "POST", headers: { "x-jazu-live-role": "subscriber", "x-jazu-capability": stream.id } })).then(response => response.body?.cancel()).catch(() => {})
    const headers = new Headers({ upgrade: "websocket", "x-jazu-live-role": "subscriber", "x-jazu-live": JSON.stringify({ cap: stream.id, cursor: stream.cursor, expires: stream.expires_at, transport: stream.transport, ...owner }) })
    const response = await broker.fetch(new Request("https://live/subscribe", { headers })) as Response & { webSocket?: Live_Socket }
    if (response.status !== 101 || !response.webSocket) return api_error("api_offline", "Live relay rejected the connection", 503)
    const socket = response.webSocket
    const output = { "cache-control": "no-store", "content-security-policy": "sandbox; default-src 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", ...(policy.deprecation ? { deprecation: policy.deprecation } : {}), ...(policy.sunset ? { sunset: policy.sunset } : {}) }
    if (stream.transport === "websocket") return new Response(null, { status: 101, webSocket: socket, headers: { ...output, ...(owner ? { "x-jazu-websocket-usage": "Custom WebSocket messages count against your Cloudflare plan" } : {}) } } as ResponseInit)
    const encoder = new TextEncoder()
    let ended = false, controller: ReadableStreamDefaultController<Uint8Array> | undefined
    let heartbeat: ReturnType<typeof setInterval> | undefined
    const finish = (error = false) => {
        if (ended) return
        ended = true; request.signal.removeEventListener("abort", abort)
        clearInterval(heartbeat)
        keep_alive(release())
        try {
            if (error) controller?.enqueue(encoder.encode('event: jazu-error\ndata: {"code":"stream_unavailable","message":"Reconnect; authorization or replay history may have expired"}\n\n'))
            controller?.close()
        } catch { /* The response may already be cancelled by the transport. */ }
        socket.close(1000)
    }
    const abort = () => finish()
    const body = new ReadableStream<Uint8Array>({
        start(value) {
            controller = value
            controller.enqueue(encoder.encode(": connected\n\n"))
            heartbeat = setInterval(() => { try { if (!ended) controller?.enqueue(encoder.encode(": heartbeat\n\n")) } catch { finish() } }, 25000)
            socket.addEventListener("message", event => {
                if (ended) return
                try {
                    const value = JSON.parse(String(event.data))
                    if (!relay_events({ type: "events", caps: [stream.id], cursor: value.id, events: [value], closed: false })) throw Error()
                    const bytes = encoder.encode(`id: ${value.id}\nevent: ${value.event}\ndata: ${JSON.stringify(value.data)}\n\n`)
                    if ((controller!.desiredSize ?? 0) < bytes.length) throw Error()
                    controller!.enqueue(bytes)
                } catch { finish(true) }
            })
            socket.addEventListener("close", event => finish(event.code !== 1000))
            socket.addEventListener("error", () => finish(true))
            request.signal.addEventListener("abort", abort, { once: true })
            socket.accept()
            if (request.signal.aborted) finish()
        },
        async cancel() { ended = true; clearInterval(heartbeat); request.signal.removeEventListener("abort", abort); socket.close(1000); await release() }
    }, new ByteLengthQueuingStrategy({ highWaterMark: 256 * 1024 }))
    return new Response(body, { headers: { ...output, "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" } })
}
