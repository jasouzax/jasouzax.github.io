/* Terminate LAN TLS while preserving HTTP/WebSocket semantics for the one loopback backend. */
import { createServer } from "node:https"
import { request } from "node:http"
import type { Tls_Config } from "./tls.ts"
import { once } from "node:events"

export async function tls_proxy(target: URL, host: string, port: number, tls: Tls_Config, token: string): Promise<{ url: URL, close(): Promise<void> }> {
    const headers = (input: Record<string, any>) => ({ ...input, "x-jazu-local-token": token, "x-forwarded-proto": "https" })
    const target_url = (path: string) => path.startsWith("/") ? new URL(target.origin + path) : undefined
    const server = createServer({ key: tls.key, cert: tls.cert }, (incoming, outgoing) => {
        const url = target_url(incoming.url ?? "/")
        if (!url) { outgoing.writeHead(400); outgoing.end("Invalid request path"); return }
        const upstream = request(url, { method: incoming.method, headers: headers(incoming.headers) }, response => { outgoing.writeHead(response.statusCode ?? 502, response.headers); response.pipe(outgoing) })
        upstream.on("error", () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end("Local backend unavailable") })
        incoming.on("aborted", () => upstream.destroy()); outgoing.on("close", () => upstream.destroy()); incoming.pipe(upstream)
    })
    server.on("upgrade", (incoming, socket, head) => {
        const url = target_url(incoming.url ?? "/")
        if (!url) { socket.destroy(); return }
        const upstream = request(url, { method: incoming.method, headers: headers(incoming.headers) })
        upstream.on("upgrade", (response, peer, extra) => {
            socket.write(`HTTP/1.1 ${response.statusCode ?? 101} ${response.statusMessage ?? "Switching Protocols"}\r\n${response.rawHeaders.reduce((text, value, index, all) => index % 2 ? text : `${text}${value}: ${all[index + 1]}\r\n`, "")}\r\n`)
            if (head.length) peer.write(head); if (extra.length) socket.write(extra)
            socket.pipe(peer); peer.pipe(socket); socket.on("error", () => peer.destroy()); peer.on("error", () => socket.destroy()); socket.on("close", () => peer.destroy())
        })
        upstream.on("response", response => { socket.write(`HTTP/1.1 ${response.statusCode ?? 502} Rejected\r\nConnection: close\r\n\r\n`); socket.end(); response.resume() })
        upstream.on("error", () => socket.destroy()); upstream.end()
    })
    const sockets = new Set<import("node:net").Socket>()
    server.on("connection", socket => { sockets.add(socket); socket.once("close", () => sockets.delete(socket)) })
    server.listen(port, host); await once(server, "listening")
    const address = host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "[::1]" : host.includes(":") ? `[${host}]` : host
    return { url: new URL(`https://${address}:${(server.address() as { port: number }).port}`), close: () => new Promise(resolve => { server.close(() => resolve()); for (const socket of sockets) socket.destroy() }) }
}
