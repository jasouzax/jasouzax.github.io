/* Serve the authored site with static-only or persistent local cloud modes, sharing one public listener. */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { once } from "node:events"
import { output_directory } from "../../shared/paths.ts"
import { load_config } from "../../shared/config.ts"
import { serve } from "./serve/http.ts"
import type { flags } from "../cli/config.ts"
import { randomBytes } from "node:crypto"
import { serve_tls } from "./serve/tls.ts"
import { tls_proxy, api_proxy } from "./serve/proxy.ts"
import { host_login_required } from "../../shared/host/login.ts"
import { serve_tor } from "./serve/tor.ts"

export type Serve_Handle = { url: URL, api_url?: URL, close(): Promise<void>, fingerprint?: string }
export async function serve_command(root: string, flags: flags, options: { native?: boolean } = {}): Promise<Serve_Handle> {
    const config = await load_config(root, { file: flags.config_file ? String(flags.config_file) : undefined, overrides: flags.config_overrides ? JSON.parse(String(flags.config_overrides)) : undefined })
    const host = String(flags.host ?? config.serve.host), port = Number(flags.port ?? config.serve.port), static_only = flags.host_login ? false : flags.static ?? config.serve.static
    if (!Number.isInteger(port) || port < 0 || port > 65535 || !/^[a-zA-Z\d.:-]+$/.test(host)) throw new Error("Invalid serve host or port")
    const out = output_directory(root, String(flags.out ?? "dist"))
    if (!existsSync(join(out, ".jazu_output.json"))) { const {run_build,show}=await import("./make.ts");show(await run_build(root,flags,false)) }
    const certificate = flags.cert ?? config.serve.cert, key = flags.key ?? config.serve.key
    const onion = typeof flags.tor === "string" ? flags.tor : config.serve.onion
    const tls = !static_only || certificate || key || flags.https ? await serve_tls(root, host, certificate ? String(certificate) : undefined, key ? String(key) : undefined, onion) : undefined
    const proxy_token = tls ? randomBytes(32).toString("hex") : undefined
    const backend_host = tls ? "127.0.0.1" : host, backend_port = tls ? 0 : port
    let backend: Serve_Handle
    if (!static_only) backend = await (await import("./serve/cloud.ts")).cloud_serve(root, out, config, backend_host, backend_port, { proxy_token, onion, browser: true, login_required: Boolean(flags.host_login) || host_login_required(options.native ?? Boolean(process.versions.electron), process.geteuid?.()) })
    else {
        const server = serve(out, backend_port, backend_host)
        if (!server.listening) await once(server, "listening")
        backend = { url: new URL(`http://${backend_host === "0.0.0.0" ? "127.0.0.1" : backend_host === "::" ? "[::1]" : backend_host.includes(":") ? `[${backend_host}]` : backend_host}:${(server.address() as { port: number }).port}`), close: () => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections() }) }
    }
    let proxy: Awaited<ReturnType<typeof tls_proxy>> | undefined, tor: Awaited<ReturnType<typeof serve_tor>> | undefined
    let api: Awaited<ReturnType<typeof api_proxy>> | undefined, ports: { site: string, api: string } | undefined
    try {
        if (tls) {
            proxy = await tls_proxy(backend.url, host, port, tls, proxy_token!, () => ports)
            if (!static_only) { api = await api_proxy(backend.url, host, tls, proxy_token!, () => ports); ports = { site: proxy.url.port || "443", api: api.url.port || "443" } }
            console.log(`LAN certificate SHA-256: ${tls.fingerprint}`)
        }
        if (onion) tor = await serve_tor(root, onion, backend.url, undefined, backend.api_url)
        const url = proxy?.url ?? backend.url
        const api_url = api?.url ?? backend.api_url
        console.log(`Website ready at ${url.origin}`)
        if (api_url) console.log(`Custom APIs ready at ${api_url.origin}`)
        return { url, ...(api_url ? { api_url } : {}), ...(tls ? { fingerprint: tls.fingerprint } : {}), async close() { await tor?.close(); await api?.close(); await proxy?.close(); await backend.close() } }
    } catch (error) { await tor?.close(); await api?.close(); await proxy?.close(); await backend.close(); throw error }
}
