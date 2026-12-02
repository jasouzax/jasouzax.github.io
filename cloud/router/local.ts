/* Only the local emulator's private proxy token may reconstruct an HTTPS origin after loopback TLS termination. */
const ports = new WeakMap<Request, { site: string, api: string }>()
export const local_api_ports = (request: Request) => ports.get(request)
export function local_request(request: Request, token?: string): Request {
    if (!token || request.headers.get("x-jazu-local-token") !== token || request.headers.get("x-forwarded-proto") !== "https") return request
    const url = new URL(request.url); url.protocol = "https:"
    const rewritten = new Request(url, request)
    const site = request.headers.get("x-jazu-local-site-port") ?? "", api = request.headers.get("x-jazu-local-api-port") ?? ""
    if (/^[1-9][0-9]{0,4}$/.test(site) && /^[1-9][0-9]{0,4}$/.test(api) && Number(site) <= 65535 && Number(api) <= 65535 && site !== api) ports.set(rewritten, { site, api })
    rewritten.headers.delete("x-jazu-local-token"); rewritten.headers.delete("x-forwarded-proto")
    rewritten.headers.delete("x-jazu-local-site-port"); rewritten.headers.delete("x-jazu-local-api-port")
    return rewritten
}
export function local_host(host: string, encoded?: string): boolean {
    if (!encoded) return false
    try { const hosts: unknown = JSON.parse(encoded); return Array.isArray(hosts) && hosts.length <= 256 && hosts.every(host => typeof host === "string") && hosts.includes(host) } catch { return false }
}
