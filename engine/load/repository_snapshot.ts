import { valid_subdomain_id } from "../../shared/content/ids.ts"
import { valid_branch } from "../../shared/content/pipeline.ts"
export type Repository_Snapshot = { branches: Record<string, string | null> }
export type Repository_Snapshots = Record<string, Repository_Snapshot>

export function repository_snapshots(value: Repository_Snapshots): Repository_Snapshots {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("Repository snapshots must be a map")
    const result: Repository_Snapshots = Object.create(null)
    for (const id of Object.keys(value).sort()) {
        const entry = value[id]
        if (!valid_subdomain_id(id) || !entry || typeof entry !== "object" || Object.keys(entry).some(key => key !== "branches") || !entry.branches || typeof entry.branches !== "object" || Array.isArray(entry.branches)) throw Error("Invalid public repository snapshot")
        const branches: Record<string, string | null> = Object.create(null)
        for (const branch of Object.keys(entry.branches).sort()) {
            const commit = entry.branches[branch]
            if (!valid_branch(branch) || commit !== null && (typeof commit !== "string" || !/^(?:[a-f\d]{40}|[a-f\d]{64})$/.test(commit))) throw Error("Repository snapshots require branch names and commit hashes only")
            branches[branch] = commit
        }
        result[id] = { branches }
    }
    return result
}
