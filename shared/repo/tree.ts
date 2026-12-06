import { git_oid } from "./history.ts"

export type Repository_Entry = { name: string, mode: string, kind: "tree" | "blob" | "commit", hash: string }
const modes: Record<string, string[]> = { tree: ["040000"], blob: ["100644", "100755", "120000"], commit: ["160000"] }

export function repository_tree(value: unknown): Repository_Entry[] {
    const entries = (value as { entries?: unknown })?.entries
    if (!Array.isArray(entries) || entries.length > 10000) throw new Error("Invalid repository directory")
    const names = new Set<string>()
    return entries.map(entry => {
        if (!entry || typeof entry.name !== "string" || !entry.name || /[/\\\0]/.test(entry.name)
            || [".", ".."].includes(entry.name) || names.has(entry.name) || !git_oid.test(entry.hash)
            || !["tree", "blob", "commit"].includes(entry.kind)
            || !(modes[entry.kind] ?? []).includes(entry.mode)) throw new Error("Invalid repository entry")
        names.add(entry.name)
        return { name: entry.name, mode: entry.mode, kind: entry.kind, hash: entry.hash }
    })
}
