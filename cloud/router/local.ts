/* Only the local emulator's private proxy token may reconstruct an HTTPS origin after loopback TLS termination. */
export function local_request(request: Request, token?: string): Request {
    if (!token || request.headers.get("x-jazu-local-token") !== token || request.headers.get("x-forwarded-proto") !== "https") return request
    const url = new URL(request.url); url.protocol = "https:"
    const rewritten = new Request(url, request)
    rewritten.headers.delete("x-jazu-local-token"); rewritten.headers.delete("x-forwarded-proto")
    return rewritten
}
export function local_host(host: string, encoded?: string): boolean {
    if (!encoded) return false
    try { const hosts: unknown = JSON.parse(encoded); return Array.isArray(hosts) && hosts.length <= 256 && hosts.every(host => typeof host === "string") && hosts.includes(host) } catch { return false }
}
