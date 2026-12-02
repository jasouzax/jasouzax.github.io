/* Only explicit public source metadata crosses the deploy/runtime boundary. Content and private server settings never do. */
import { valid_subdomain_id } from "../ids.ts"
import type { Project_Declaration } from "../pipeline.ts"
import type { Repo_Source } from "../repo.ts"
import { public_repository_source } from "./public.ts"

export type Public_Repository = { version: 1, revision: string, sources: Repo_Source[] }
export type Public_Repository_Catalog = Record<string, Public_Repository>
async function revision(sources: Repo_Source[]): Promise<string> {
    const bytes = new TextEncoder().encode(JSON.stringify(sources))
    return [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map(byte => byte.toString(16).padStart(2, "0")).join("")
}

export async function public_repository_catalog(declarations: ReadonlyMap<string, Project_Declaration>, domain = ""): Promise<Public_Repository_Catalog> {
    const result: Public_Repository_Catalog = Object.create(null)
    for (const [id, project] of [...declarations].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
        if (project.private || project.confidential) continue
        if (!valid_subdomain_id(id)) throw Error("Invalid public repository id")
        const sources = (project.sources ?? (project.remote ? [{ type: "git" as const, value: project.remote }] : [])).flatMap(source => {
            const value = public_repository_source(source, domain)
            return value ? [value] : []
        })
        if (sources.length > 64) throw Error("A public repository supports at most 64 fallback sources")
        result[id] = { version: 1, revision: await revision(sources), sources }
    }
    return result
}

export async function read_public_repository(value: unknown, domain = ""): Promise<Public_Repository | null> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    const entry = value as Public_Repository
    if (Object.keys(entry).some(key => !["version", "revision", "sources"].includes(key)) || entry.version !== 1 || typeof entry.revision !== "string" || !/^[a-f\d]{64}$/.test(entry.revision) || !Array.isArray(entry.sources) || entry.sources.length > 64) return null
    const sources: Repo_Source[] = []
    for (const source of entry.sources) {
        if (!source || typeof source !== "object" || Array.isArray(source) || Object.keys(source).some(key => !["type", "value"].includes(key)) || typeof source.type !== "string" || typeof source.value !== "string") return null
        const normalized = public_repository_source(source, domain)
        if (!normalized || normalized.type !== source.type || normalized.value !== source.value) return null
        sources.push(normalized)
    }
    return await revision(sources) === entry.revision ? { version: 1, revision: entry.revision, sources } : null
}
