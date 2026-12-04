/* Strip unauthenticated root desktops before the browser can render or initialize them. */
import { read_session } from "../api/auth.ts"
import { host_user } from "../api/auth/host.ts"
import type { Work_Env } from "../api/work.ts"

// The Worker runtime supplies HTMLRewriter; keep its small used surface explicit.
type Rewrite_Element = { setAttribute(name: string, value: string): void, setInnerContent(value: string): void, remove(): void }
declare const HTMLRewriter: { new(): { on(selector: string, handler: { element(element: Rewrite_Element): void }): InstanceType<typeof HTMLRewriter>, transform(response: Response): Response } }

export async function host_login_page(request: Request, response: Response, env: Work_Env): Promise<Response> {
    if (env.HOST_LOGIN_REQUIRED !== "1" || !host_user(env)) return response
    const payload = new URL(request.url).pathname.endsWith("/index.json")
    if (!payload && !response.headers.get("content-type")?.includes("text/html")) return response
    const headers = new Headers(response.headers)
    headers.set("cache-control", "no-store")
    headers.set("vary", "Cookie")
    // Avoid a cached authenticated document being reused after logout.
    headers.delete("etag"); headers.delete("last-modified")
    if (await read_session(request, env)) return new Response(response.body, { status: response.status, headers })
    if (payload) return new Response(null, { status: 401, headers })
    if (!response.headers.get("content-type")?.includes("text/html")) return new Response(response.body, { status: response.status, headers })
    const html = await response.text()
    headers.delete("content-length"); headers.delete("content-encoding")
    const source = new Response(html, { status: response.status, headers })
    if (!/class=["'][^"']*\bdesk\b[^"']*["']/.test(html)) return source
    return new HTMLRewriter()
        .on("html", { element(element) { element.setAttribute("data-host-login-gate", "") } })
        .on("#main-content", { element(element) { element.setInnerContent("") } })
        .on(".site_foot, #loading_overlay", { element(element) { element.remove() } })
        .transform(source)
}
