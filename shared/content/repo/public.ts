/* Public fallback eligibility is stricter than a private node's authenticated upstream configuration. */
import { repo_sources, type Repo_Source } from "../repo.ts"

export function public_repository_url(value: string, domain = ""): URL | null {
    try {
        const url = new URL(value), host = url.hostname.toLowerCase().replace(/\.$/, ""), own = domain.toLowerCase().replace(/\.$/, "")
        if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return null
        // DNS provider names only: never publish loopback, IP literals, local names or this site's own routing hosts.
        if (!host.includes(".") || host.includes(":") || /^\d+(?:\.\d+)*$/.test(host) || /(?:^|\.)(?:localhost|local|internal|invalid|test)$/.test(host) || own && (host === own || host.endsWith(`.${own}`))) return null
        url.hostname = host
        return url
    } catch { return null }
}

export function public_repository_source(source: Repo_Source, domain = ""): Repo_Source | null {
    if (typeof source.value !== "string" || source.value.length > 8192) return null
    let normalized: Repo_Source[]
    try { normalized = repo_sources(`${source.type}:${source.value}`) } catch { return null }
    if (normalized.length !== 1) return null
    const item = normalized[0]
    if (["git", "deb", "rpm"].includes(item.type)) {
        const url = public_repository_url(item.value, domain)
        if (!url || item.type === "git" && url.pathname === "/") return null
        return { type: item.type, value: url.href }
    }
    if (item.type === "docker") {
        const first = item.value.split("/")[0]
        const registry = first.includes(".") || item.value.includes("/") && first.includes(":") ? first : "registry-1.docker.io"
        if (!public_repository_url(`https://${registry}/`, domain)) return null
    }
    return item.type === "pypi" ? { type: "pypi", value: item.value.toLowerCase().replace(/[-_.]+/g, "-") } : item
}
