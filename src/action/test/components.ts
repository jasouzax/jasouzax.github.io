/* Audit the CDD's hierarchy, references and commit rules without changing it or accepting work for the owner. */
import { existsSync, readFileSync } from "node:fs"
import { join, resolve, relative, sep } from "node:path"
import { execFileSync } from "node:child_process"

export type Component_Issue = { line: number, message: string }
type Item = { line: number, indent: number, state: string, body: string, children: Item[], notes: string[], key: string }
const uri_pattern = /(?:obj|cmp):\/[a-zA-Z0-9_./-]+|\{codebase\}\/[^`\s,;()]+/g
const uris = (text: string): string[] => [...new Set(text.match(uri_pattern) ?? [])].filter(uri => !uri.endsWith("/...") && !uri.slice(uri.indexOf("/") + 1).includes("{") && !/[<>*]/.test(uri))
function document_items(text: string): { items: Item[], orphan: number[], lines: string[] } {
    const items: Item[] = [], stack: Item[] = [], orphan: number[] = [], lines = text.replace(/\r/g, "").split("\n")
    let fenced = false
    for (let index = 0; index < lines.length; index++) {
        const line = lines[index]
        if (/^\s*```/.test(line)) { fenced = !fenced; continue }
        if (fenced) continue
        if (/^#{1,6}\s/.test(line)) stack.length = 0
        const match = /^(\s*)- \[([ *!?/x])\] (.*)$/.exec(line)
        if (match) {
            const indent = match[1].length
            while (stack.length && stack.at(-1)!.indent >= indent) stack.pop()
            const parent = stack.at(-1), body = match[3], title = body.split(" - ")[0]
            const item: Item = { line: index + 1, indent, state: match[2], body, children: [], notes: [], key: `${parent?.key ?? ""}/${title}` }
            parent?.children.push(item); items.push(item); stack.push(item)
        } else if (/^\s*>/.test(line)) {
            const parent = stack.at(-1)
            if (!parent || line.search(/\S/) <= parent.indent) orphan.push(index + 1)
            else parent.notes.push(line.replace(/^\s*>\s?/, ""))
        }
    }
    return { items, orphan, lines }
}
function path_exists(root: string, uri: string): boolean {
    const path = resolve(root, uri.slice("{codebase}/".length)), rel = relative(root, path)
    if (rel === ".." || rel.startsWith(`..${sep}`)) return false
    return [path, `${path}.ts`, `${path}.tsx`].some(file => existsSync(file))
}
export function check_components(text: string, root: string): Component_Issue[] {
    const { items, orphan } = document_items(text), issues: Component_Issue[] = orphan.map(line => ({ line, message: "Blockquote is not attached to a component" })), defined = new Map<string, Item>()
    const issue = (item: Item, message: string) => issues.push({ line: item.line, message })
    const descendants = (item: Item): Item[] => item.children.flatMap(child => [child, ...descendants(child)])
    for (const item of items) {
        if (item.state === "?" && descendants(item).some(child => !["?", "x"].includes(child.state))) issue(item, "A [?] parent has unfinished descendants")
        if (item.state === "x" && descendants(item).some(child => child.state !== "x")) issue(item, "An [x] parent has unaccepted descendants; the owner must resolve this")
        if (["*", "!"].includes(item.state) && !item.notes.length) issue(item, `A [${item.state}] component requires a blockquote`)
        if (item.notes.length && !["/", "*", "!"].includes(item.state)) issue(item, "Blockquotes are allowed only under [/], [*] or [!]")
        if (item.state === "/" && item.notes.length && !item.notes[0].startsWith("Missing:")) issue(item, "An incomplete component's note must start with Missing:")
        for (const uri of uris(item.body.split(" - ")[0])) {
            if (defined.has(uri)) issue(item, `Duplicate URI ${uri}`)
            else defined.set(uri, item)
        }
        if (item.state !== " ") for (const uri of uris(item.body).filter(uri => uri.startsWith("{codebase}/"))) if (!path_exists(root, uri)) issue(item, `Missing codebase path ${uri}`)
    }
    for (const item of items) for (const uri of uris(item.body)) {
        if (uri.startsWith("{codebase}/")) {
            if (!defined.has(uri) && !path_exists(root, uri)) issue(item, `Unresolved codebase reference ${uri}`)
        } else if (!defined.has(uri)) issue(item, `Unresolved reference ${uri}`)
    }
    let fenced = false
    for (const [index, line] of text.replace(/\r/g, "").split("\n").entries()) {
        if (/^\s*```/.test(line)) { fenced = !fenced; continue }
        if (fenced || /^\s*(?:>|- \[[ *!?/x]\])/.test(line)) continue
        for (const uri of uris(line)) if (!defined.has(uri) && (!uri.startsWith("{codebase}/") || !path_exists(root, uri))) issues.push({ line: index + 1, message: `Unresolved reference ${uri}` })
    }
    return issues
}
export function normalized_vision(text: string): string {
    return text.replace(/\r/g, "").split("\n").filter(line => !/^\s*>/.test(line)).map(line => line.replace(/^(\s*- )\[[ *!?/x]\]/, "$1[]")).join("\n")
}
const git = (root: string, args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024 }).trim()
function version(root: string, commit: string): string { try { return execFileSync("git", ["-C", root, "show", `${commit}:COMPONENTS.md`], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 8 * 1024 * 1024 }) } catch { return "" } }
export function check_component_history(root: string, after?: string, owner_email = ""): Component_Issue[] {
    const issues: Component_Issue[] = []
    if (after && !/^(?:[a-f\d]{7,40}|HEAD(?:~\d+)?)$/i.test(after)) throw new Error("The components range must be a commit hash")
    const base = after ? git(root, ["rev-parse", "--verify", `${after}^{commit}`]) : undefined
    const commits = base ? git(root, ["rev-list", "--reverse", `${base}..HEAD`]).split("\n").filter(Boolean) : [git(root, ["rev-parse", "HEAD"])]
    for (const commit of commits) {
        const parents = git(root, ["rev-list", "--parents", "-n", "1", commit]).split(" ").slice(1)
        if (parents.length > 1) {
            const accepted = parents.map(parent => new Map(document_items(version(root, parent)).items.map(item => [item.key, item.state])))
            if (document_items(version(root, commit)).items.some(item => item.state === "x" && accepted.every(parent => parent.get(item.key) !== "x")) && git(root, ["show", "-s", "--format=%ae", commit]).toLowerCase() !== owner_email.toLowerCase()) issues.push({ line: 1, message: `${commit.slice(0, 12)}: Only owner.email may introduce [x] in a merge resolution` })
            continue
        }
        const files = git(root, ["diff-tree", "--root", "--no-commit-id", "--name-only", "-r", commit]).split("\n").filter(Boolean)
        const subject = git(root, ["show", "-s", "--format=%s", commit]), docs_commit = subject.startsWith("docs(components):")
        const problem = (message: string) => issues.push({ line: 1, message: `${commit.slice(0, 12)}: ${message}` })
        if (docs_commit && (files.length !== 1 || files[0] !== "COMPONENTS.md")) problem("A docs(components) commit must touch only COMPONENTS.md")
        if (!files.includes("COMPONENTS.md")) continue
        const before = parents[0] ? version(root, parents[0]) : "", after_text = version(root, commit)
        const changed = normalized_vision(before) !== normalized_vision(after_text)
        if (docs_commit && !changed) problem("A docs(components) commit must change the vision, not just checkboxes or notes")
        if (!docs_commit && changed) problem("A vision change requires a separate docs(components) commit")
        const accepted = new Map(document_items(before).items.map(item => [item.key, item.state]))
        if (document_items(after_text).items.some(item => item.state === "x" && accepted.get(item.key) !== "x") && git(root, ["show", "-s", "--format=%ae", commit]).toLowerCase() !== owner_email.toLowerCase()) problem("Only owner.email may add [x] acceptance marks")
    }
    return issues
}
export function components_command(root: string, after?: string): void {
    const file = join(root, "COMPONENTS.md"), owner = JSON.parse(readFileSync(join(root, "config.json"), "utf8")).owner?.email ?? ""
    const issues = [...check_components(readFileSync(file, "utf8"), root), ...check_component_history(root, after, owner)]
    for (const issue of issues) console.error(`COMPONENTS.md:${issue.line}: ${issue.message}`)
    if (issues.length) throw new Error(`Components check failed with ${issues.length} issues`)
    console.log("Components check passed")
}
