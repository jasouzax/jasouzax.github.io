/* A local workerd owns the public listener; static assets use a distinct loopback server to prevent forwarding loops. */
import { build } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { once } from "node:events"
import { randomBytes } from "node:crypto"
import type { site_config } from "../../../shared/config.ts"
import { serve } from "./http.ts"
import { migrate_local } from "./migrations.ts"
import { local_hosts } from "./tls.ts"
import { host_identity, host_authenticator, type Host_Identity } from "./identity.ts"
import { local_origin, local_channels } from "./node.ts"
import { api_proxy } from "./proxy.ts"
import { host_login_required } from "../../../shared/host/login.ts"

export async function cloud_serve(root: string, out: string, config: site_config, host: string, port: number, options: { proxy_token?: string, onion?: string, browser?: boolean, login_required?: boolean, identity?: Host_Identity, verify_password?: (username: string, password: string) => Promise<boolean> } = {}): Promise<{ url: URL, api_url: URL, close(): Promise<void>, miniflare: Miniflare }> {
    const source = fileURLToPath(new URL("../../../", import.meta.url)), assets = serve(out, 0, "127.0.0.1")
    let runtime: Miniflare | undefined, node: Awaited<ReturnType<typeof local_origin>> | undefined, channels: Awaited<ReturnType<typeof local_channels>> | undefined
    let api: Awaited<ReturnType<typeof api_proxy>> | undefined
    const close_assets = () => new Promise<void>(resolve => { assets.close(() => resolve()); assets.closeIdleConnections() })
    try {
        if (!assets.listening) await once(assets, "listening")
        const bundled = await build({ entryPoints: [join(source, "cloud/router/index.ts")], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", logLevel: "error" })
        const bindings: Record<string, string> = { DOMAIN: "localhost", LOCAL_HOSTS: JSON.stringify(local_hosts(host, options.onion)), PAGES_ORIGIN: `http://127.0.0.1:${(assets.address() as { port: number }).port}`, PUBLIC_PROJECTS: "[]", ...(options.proxy_token ? { LOCAL_PROXY_TOKEN: options.proxy_token } : {}) }
        for (const name of ["AUTH_JWT_SECRET", "WORK_FALLBACK_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]) if (process.env[name]) bindings[name] = process.env[name]!
        bindings.ORIGIN_HMAC_SECRET = randomBytes(32).toString("hex"); bindings.SERVER_AGENT_SECRET = randomBytes(32).toString("hex")
        node = await local_origin(root, bindings.ORIGIN_HMAC_SECRET)
        bindings.PERSONAL_ORIGIN = node.url.origin
        bindings.NODE_ORIGINS = JSON.stringify({ personal: node.url.origin })
        if (node.repository_auth) bindings.LOCAL_REPO_AUTH = node.repository_auth
        const identity = options.identity ?? host_identity()
        bindings.HOST_IDENTITY = JSON.stringify(identity)
        if (options.login_required ?? host_login_required(Boolean(process.versions.electron), process.geteuid?.())) bindings.HOST_LOGIN_REQUIRED = "1"
        bindings.WORK_OWNER_EMAIL = identity.email
        const authenticate = host_authenticator(identity, options.verify_password)
        const runtime_options: Parameters<typeof convertV4MiniflareOptions>[0] = { name: "jazu-local", rootPath: root, script: bundled.outputFiles[0].text, modules: true, compatibilityDate: "2026-11-04", compatibilityFlags: ["enable_request_signal"], host, port, cf: false, bindings, serviceBindings: { HOST_AUTH: request => authenticate(request as unknown as Request) }, resourcePersistencePath: join(root, ".server/serve/cloud"), d1Databases: { DB: "jazu-local" }, kvNamespaces: { REGISTRY: "jazu-local" }, r2Buckets: { ASSETS: "jazu-local" }, durableObjects: { REALTIME: { className: "Realtime_Hub", useSQLite: true }, SERVER_HUB: { className: "Server_Hub", useSQLite: true }, API_LIVE: { className: "Api_Live", useSQLite: true } } };
        runtime = new Miniflare(convertV4MiniflareOptions(runtime_options))
        const url = await runtime.ready
        if (["0.0.0.0", "[::]"].includes(url.hostname)) url.hostname = "127.0.0.1"
        api = await api_proxy(url, host)
        bindings.LOCAL_SITE_PORT = url.port; bindings.LOCAL_API_PORT = api.url.port
        await runtime.setOptions(convertV4MiniflareOptions({ ...runtime_options, port: Number(url.port), bindings }))
        await migrate_local(await runtime.getD1Database("DB"), join(source, "cloud/db/migrations"))
        await node.activate(url)
        channels = await local_channels(root, url, bindings.SERVER_AGENT_SECRET, options.browser)
        const miniflare = runtime
        return { url, api_url: api.url, miniflare, async close() { await api?.close(); await channels?.close(); await node?.close(); await miniflare.dispose(); await close_assets() } }
    } catch (error) { await api?.close(); await channels?.close(); await node?.close(); await runtime?.dispose(); await close_assets(); throw error }
}
