/* Public, read-only package providers. Signed metadata and artifact bytes are never rewritten. */
import type { worker_env } from "../router/index.ts"
import type { Repo_Source } from "../../shared/content/repo.ts"
import { public_repository_url } from "../../shared/content/repo/public.ts"
import { repository_catalog_entry } from "./catalog.ts"
import { api_error } from "../security/headers.ts"

type Fetcher = (request: Request) => Promise<Response>
type Target = { url: URL, root: string, image?: string, digest?: string }
const digest = /^sha256:[a-f0-9]{64}$/

async function token_text(response: Response): Promise<string | null> {
    const reader = response.body?.getReader()
    if (!reader) return null
    const chunks: Uint8Array[] = []
    let length = 0
    for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > 65536) { await reader.cancel(); return null }
        chunks.push(value)
    }
    const bytes = new Uint8Array(length)
    let offset = 0
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
    return new TextDecoder().decode(bytes)
}

function redirect_url(url: URL): URL | null {
    const public_url = new URL(url)
    public_url.search = ""
    return public_repository_url(public_url.href) ? url : null
}

function relative_path(raw: string): string | null {
    try {
        const path = decodeURIComponent(raw)
        if (path.startsWith("/") || /[\\\x00-\x20?#%]/.test(path) || path.split("/").some(part => part === "." || part === "..")) return null
        return path
    } catch { return null }
}

function target(source: Repo_Source, path: string, protocol: string): Target | null {
    if (protocol === "npm" && source.type === "npm") {
        const name = source.value
        if (path !== name && !path.startsWith(name + "/")) return null
        return { url: new URL(path, "https://registry.npmjs.org/"), root: `/${name}` }
    }
    if (protocol === "pypi" && source.type === "pypi") {
        const name = source.value
        if (path !== `simple/${name}/` && path !== `pypi/${name}/json` && !new RegExp(`^pypi/${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/[^/]+/json$`).test(path)) return null
        return { url: new URL(path, "https://pypi.org/"), root: `/${path.split("/").slice(0, 2).join("/")}/` }
    }
    if (protocol === "apt" && source.type === "deb" || protocol === "dnf" && source.type === "rpm") {
        const base = source.value.replace(/\/+$/, "") + "/"
        return { url: new URL(path, base), root: new URL(base).pathname }
    }
    if (protocol !== "v2" || source.type !== "docker") return null
    const operation = /^(manifests|blobs|tags)\/([^/]+)$/.exec(path)
    if (!operation || operation[1] === "tags" && operation[2] !== "list" || operation[1] === "blobs" && !digest.test(operation[2])) return null
    let value = source.value, pinned: string | undefined
    if (value.includes("@")) [value, pinned] = value.split("@")
    const first = value.split("/")[0]
    const explicit = value.includes("/") && (first.includes(".") || first.includes(":"))
    let registry = explicit ? first : "registry-1.docker.io"
    if (["docker.io", "index.docker.io"].includes(registry)) registry = "registry-1.docker.io"
    let image = explicit ? value.slice(first.length + 1) : value
    const tag = image.lastIndexOf(":")
    if (tag >= 0) { pinned ??= image.slice(tag + 1); image = image.slice(0, tag) }
    if (!image.includes("/") && registry === "registry-1.docker.io") image = `library/${image}`
    if (!/^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*$/.test(image)) return null
    if (operation[1] === "manifests" && pinned && operation[2] !== pinned && !digest.test(operation[2])) return null
    if (operation[1] === "manifests" && !/^[\w][\w.-]{0,127}$/.test(operation[2]) && !digest.test(operation[2])) return null
    return { url: new URL(`/v2/${image}/${path}`, `https://${registry}`), root: `/v2/${image}/`, image, digest: digest.test(operation[2]) ? operation[2] : undefined }
}

async function read(request: Request, selected: Target, upstream: Fetcher): Promise<Response | null> {
    let url = selected.url
    const headers = new Headers()
    for (const name of ["accept", "range", "if-none-match", "if-modified-since"]) if (request.headers.has(name)) headers.set(name, request.headers.get(name)!)
    let authenticated = false
    for (let redirects = 0; redirects <= 3; redirects++) {
        const response = await upstream(new Request(url, { method: request.method, headers, redirect: "manual", signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]) }))
        if (response.status === 401 && selected.image && !authenticated) {
            const challenge = response.headers.get("www-authenticate") ?? ""
            const realm = /realm="([^"]+)"/.exec(challenge)?.[1], service = /service="([^"]+)"/.exec(challenge)?.[1]
            void response.body?.cancel().catch(() => {})
            if (!/^Bearer /i.test(challenge) || !realm || !service) return null
            const token_url = new URL(realm)
            if (!public_repository_url(token_url.href) || !(token_url.origin === url.origin || url.hostname === "registry-1.docker.io" && token_url.origin === "https://auth.docker.io")) return null
            token_url.searchParams.set("service", service)
            token_url.searchParams.set("scope", `repository:${selected.image}:pull`)
            const token_response = await upstream(new Request(token_url, { redirect: "error", signal: AbortSignal.timeout(15000) }))
            if (!token_response.ok || Number(token_response.headers.get("content-length")) > 65536) { void token_response.body?.cancel(); return null }
            const text = await token_text(token_response)
            if (text === null) return null
            const result = JSON.parse(text), token = result.token ?? result.access_token
            if (typeof token !== "string" || !/^[A-Za-z0-9._~+\/-]+=*$/.test(token) || token.length > 16384) return null
            headers.set("authorization", `Bearer ${token}`)
            authenticated = true
            continue
        }
        if ([301, 302, 303, 307, 308].includes(response.status)) {
            const location = response.headers.get("location")
            void response.body?.cancel().catch(() => {})
            if (!location) return null
            const next = new URL(location, url)
            if (!redirect_url(next)) return null
            const same_repository = next.origin === selected.url.origin && next.pathname.startsWith(selected.root)
            // OCI blobs are content addressed. Registries may send them to public signed CDN URLs.
            // Credentials are scoped to the registry and never accompany a cross-origin redirect.
            if (!same_repository && !(selected.image && selected.digest && selected.url.pathname.includes("/blobs/"))) return null
            if (next.origin !== url.origin) headers.delete("authorization")
            url = next
            continue
        }
        if (![200, 206, 304].includes(response.status)) { void response.body?.cancel().catch(() => {}); return null }
        if (selected.digest && response.headers.has("docker-content-digest") && response.headers.get("docker-content-digest") !== selected.digest) { void response.body?.cancel(); return null }
        const output = new Headers(response.headers)
        for (const name of ["set-cookie", "www-authenticate", "access-control-allow-credentials"]) output.delete(name)
        output.set("cache-control", "no-store")
        return new Response(request.method === "HEAD" ? null : response.body, { status: response.status, headers: output })
    }
    return null
}

export async function public_package_read(request: Request, env: worker_env, upstream: Fetcher = fetch): Promise<Response | null> {
    if (["/v2", "/v2/"].includes(new URL(request.url).pathname)) return ["GET", "HEAD"].includes(request.method)
        ? new Response(request.method === "HEAD" ? null : "{}", { headers: { "docker-distribution-api-version": "registry/2.0", "content-type": "application/json" } })
        : api_error("method_not_allowed", "Public package sources are read-only", 405)
    const url = new URL(request.url), match = /^\/(npm|pypi|apt|dnf|v2)\/([a-z0-9-]+)\/(.*)$/.exec(url.pathname)
    if (!match) return null
    if (!["GET", "HEAD"].includes(request.method)) return api_error("method_not_allowed", "Public package sources are read-only", 405)
    const path = relative_path(match[3])
    if (path === null || url.search) return api_error("bad_path", "Invalid package path", 400)
    let repository
    try { repository = await repository_catalog_entry(env, match[2]) } catch { return api_error("origin_offline", "Package catalog unavailable", 503) }
    if (!repository) return api_error("not_found", "Unknown public package", 404)
    for (const source of repository.sources) {
        const selected = target(source, path, match[1])
        if (!selected || !public_repository_url(selected.url.href, env.DOMAIN)) continue
        try { const response = await read(request, selected, upstream); if (response) return response } catch { /* No bytes returned: try the next compatible public source. */ }
    }
    return api_error("origin_offline", "Public package sources unavailable", 503)
}
