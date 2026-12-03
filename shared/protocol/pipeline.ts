/* A deployment signal identifies an upstream ref; it never contains commands or Git object bytes. */
import { valid_subdomain_id } from "../content/ids.ts"
export type Pipeline_Signal = { project: string, repository: string, branch: "master" | "staging", commit: string }
export function pipeline_signal(value: unknown): Pipeline_Signal | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null
    const signal = value as Record<string, unknown>
    if (Object.keys(signal).length !== 4 || Object.keys(signal).some(key => !["project", "repository", "branch", "commit"].includes(key))) return null
    if (!valid_subdomain_id(signal.project) || typeof signal.repository !== "string" || !/^[a-z\d_.-]{1,100}\/[a-z\d_.-]{1,100}$/i.test(signal.repository) || !["master", "staging"].includes(String(signal.branch)) || typeof signal.commit !== "string" || !/^[a-f\d]{40,64}$/.test(signal.commit)) return null
    return { project: signal.project, repository: signal.repository.toLowerCase(), branch: signal.branch as Pipeline_Signal["branch"], commit: signal.commit }
}
export function github_repository(remote: string): string | null {
    try {
        const url = new URL(remote.replace(/^git@github\.com:/i, "https://github.com/"))
        if (!["https:", "ssh:"].includes(url.protocol) || url.hostname !== "github.com" || url.password || url.protocol === "https:" && url.username || url.port || url.search || url.hash) return null
        const path = url.pathname.replace(/^\//, "").replace(/\.git$/, "")
        return /^[a-z\d_.-]{1,100}\/[a-z\d_.-]{1,100}$/i.test(path) ? path.toLowerCase() : null
    } catch { return null }
}
