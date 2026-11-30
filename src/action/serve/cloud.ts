/* A local workerd owns the public listener; static assets use a distinct loopback server to prevent forwarding loops. */
import { build } from "esbuild"
import { Miniflare, convertV4MiniflareOptions } from "miniflare"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { once } from "node:events"
import type { Server } from "node:http"
import type { site_config } from "../../../shared/config.ts"
import { serve } from "./http.ts"
import { migrate_local } from "./migrations.ts"
import { local_hosts } from "./tls.ts"
import { host_identity, host_authenticator, type Host_Identity } from "./identity.ts"

export async function cloud_serve(root: string, out: string, config: site_config, host: string, port: number, options: { proxy_token?: string, onion?: string, identity?: Host_Identity, verify_password?: (username: string, password: string) => Promise<boolean> } = {}): Promise<{ url: URL, close(): Promise<void>, miniflare: Miniflare }> {
    const source = fileURLToPath(new URL("../../../", import.meta.url)), assets = serve(out, 0, "127.0.0.1")
    let runtime: Miniflare | undefined
    const close_assets = () => new Promise<void>(resolve => { assets.close(() => resolve()); assets.closeIdleConnections() })
    try {
        if (!assets.listening) await once(assets, "listening")
        const bundled = await build({ entryPoints: [join(source, "cloud/router/index.ts")], bundle: true, write: false, format: "esm", platform: "browser", target: "es2022", logLevel: "error" })
        const bindings: Record<string, string> = { DOMAIN: "localhost", LOCAL_HOSTS: JSON.stringify(local_hosts(host, options.onion)), PAGES_ORIGIN: `http://127.0.0.1:${(assets.address() as { port: number }).port}`, PUBLIC_PROJECTS: "[]", ...(options.proxy_token ? { LOCAL_PROXY_TOKEN: options.proxy_token } : {}) }
        for (const name of ["AUTH_JWT_SECRET", "WORK_FALLBACK_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT", "ORIGIN_HMAC_SECRET", "SERVER_AGENT_SECRET"]) if (process.env[name]) bindings[name] = process.env[name]!
        const identity = options.identity ?? host_identity()
        bindings.HOST_IDENTITY = JSON.stringify(identity)
        const authenticate = host_authenticator(identity, options.verify_password)
        runtime = new Miniflare(convertV4MiniflareOptions({ name: "jazu-local", rootPath: root, script: bundled.outputFiles[0].text, modules: true, compatibilityDate: "2026-11-04", host, port, cf: false, bindings, serviceBindings: { HOST_AUTH: request => authenticate(request as unknown as Request) }, resourcePersistencePath: join(root, ".server/serve/cloud"), d1Databases: { DB: "jazu-local" }, kvNamespaces: { REGISTRY: "jazu-local" }, r2Buckets: { ASSETS: "jazu-local" }, durableObjects: { REALTIME: { className: "Realtime_Hub", useSQLite: true }, SERVER_HUB: { className: "Server_Hub", useSQLite: true } } }))
        const url = await runtime.ready
        await migrate_local(await runtime.getD1Database("DB"), join(source, "cloud/db/migrations"))
        if (["0.0.0.0", "[::]"].includes(url.hostname)) url.hostname = "127.0.0.1"
        const miniflare = runtime
        return { url, miniflare, async close() { await miniflare.dispose(); await close_assets() } }
    } catch (error) { await runtime?.dispose(); await close_assets(); throw error }
}
