/* Terminate LAN TLS while preserving HTTP/WebSocket semantics for the one loopback backend. */
import { createServer as createHttpsServer } from "node:https"
import { request, createServer as createHttpServer } from "node:http"
import type { Tls_Config } from "./tls.ts"
import { once } from "node:events"

type Api_Ports = () => { site: string, api: string } | undefined
export async function tls_proxy(target: URL, host: string, port: number, tls: Tls_Config, token: string, ports?: Api_Ports): Promise<{ url: URL, close(): Promise<void> }> {
    return local_proxy(target, host, port, token, tls, false, ports)
}
export async function api_proxy(target: URL, host: string, tls?: Tls_Config, token = "", ports?: Api_Ports): Promise<{ url: URL, close(): Promise<void> }> {
    return local_proxy(target, host, 0, token, tls, true, ports)
}
async function local_proxy(target: URL, host: string, port: number, token: string, tls?: Tls_Config, api_only = false, ports?: Api_Ports): Promise<{ url: URL, close(): Promise<void> }> {
    const headers = (input: Record<string, any>) => { const value = ports?.(); return { ...input, ...(tls ? { "x-jazu-local-token": token, "x-forwarded-proto": "https", "x-jazu-local-site-port": value?.site ?? "", "x-jazu-local-api-port": value?.api ?? "" } : {}) } }
    const target_url = (path: string) => path.startsWith("/") ? new URL(target.origin + path) : undefined
    const allowed = (path: string) => !api_only || /^\/api\/[a-z0-9-]+\/v[1-9][0-9]{0,3}(?:\/|$|\?)/.test(path)
    const handler: import("node:http").RequestListener = (incoming, outgoing) => {
        if (!allowed(incoming.url ?? "/")) { outgoing.writeHead(404); outgoing.end(); return }
        const url = target_url(incoming.url ?? "/")
        if (!url) { outgoing.writeHead(400); outgoing.end("Invalid request path"); return }
        const upstream = request(url, { method: incoming.method, headers: headers(incoming.headers) }, response => { outgoing.writeHead(response.statusCode ?? 502, response.headers); response.pipe(outgoing) })
        upstream.on("error", () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end("Local backend unavailable") })
        incoming.on("aborted", () => upstream.destroy()); outgoing.on("close", () => upstream.destroy()); incoming.pipe(upstream)
    }
    const server = tls ? createHttpsServer({ key: tls.key, cert: tls.cert }, handler) : createHttpServer(handler)
    server.on("upgrade", (incoming, socket, head) => {
        if (!allowed(incoming.url ?? "/")) { socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n"); return }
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
    return { url: new URL(`${tls ? "https" : "http"}://${address}:${(server.address() as { port: number }).port}`), close: () => new Promise(resolve => { server.close(() => resolve()); for (const socket of sockets) socket.destroy() }) }
}
