/* The only client-home HTTP entrance verifies the complete signed body before parsing identity or paths. */
import type { IncomingMessage } from "node:http"
import { verify_origin } from "../../../shared/sign.ts"
import { client_home } from "./homes.ts"
import { Fs_Error } from "../../../shared/host/fs.ts"
import { api_error } from "../../../shared/http.ts"

export async function work_files(incoming: IncomingMessage, base: string, secret: string, seen: Map<string, number>): Promise<Response> {
    if (incoming.method !== "POST") return api_error("unauthorized", "Signed Work command required", 401)
    const chunks: Buffer[] = []; let length = 0
    for await (const part of incoming) { length += part.length; if (length > 550000) return api_error("invalid_request", "Client command is too large", 413); chunks.push(Buffer.from(part)) }
    const headers = new Headers()
    for (const name of ["x-jazu-time", "x-jazu-nonce", "x-jazu-client", "x-jazu-signature", "x-jazu-body"]) if (typeof incoming.headers[name] === "string") headers.set(name, incoming.headers[name])
    const request = new Request(`http://127.0.0.1${incoming.url}`, { method: "POST", headers, body: Buffer.concat(chunks).toString("utf8") })
    if (headers.get("x-jazu-client") !== "work-files" || !await verify_origin(request, secret, seen)) return api_error("unauthorized", "Signed Work command required", 401)
    try {
        const data = await request.json() as { key: string, username: string, operation: Parameters<typeof client_home>[2] }
        return Response.json({ result: await client_home(base, data, data.operation) }, { headers: { "cache-control": "no-store" } })
    } catch (error) {
        return Response.json({ error: { code: error instanceof Fs_Error ? error.code : "EIO", message: "Client filesystem operation failed" } }, { status: 400, headers: { "cache-control": "no-store" } })
    }
}
