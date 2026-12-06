/** Historical trees and blobs are pinned reads. Editing a blob can only save a copy through the normal destination picker. */
import { state, text, new_window, focus_window } from "../../index.ts"
import { is_dirty } from "../../plugin/flow.ts"
import { uri_handlers, load_file, open_source } from "../../window/index.ts"
import { git_oid } from "../../../shared/repo/history.ts"
import { repository_tree } from "../../../shared/repo/tree.ts"
import { repository_bytes, repository_json } from "./read.ts"

export function init_version_files(panel: HTMLElement, base: URL, tools: HTMLElement, status: HTMLElement, signal: AbortSignal): (commit?: string) => void {
    const browse = document.createElement("button"), up = document.createElement("button")
    browse.type = up.type = "button"; browse.textContent = text("version_browse"); browse.disabled = true
    up.textContent = text("version_up"); up.hidden = true
    tools.append(browse, up)
    const files = document.createElement("div"); files.className = "version_files"; files.hidden = true; panel.append(files)
    let commit = "", directory = "", visible = false, serial = 0, request: AbortController | undefined
    const endpoint = (action: "tree" | "blob", path: string) => {
        const url = new URL(base)
        url.pathname = url.pathname.replace(/\/log$/, `/${action}`)
        url.search = ""; url.searchParams.set("ref", commit); url.searchParams.set("path", path)
        return url
    }
    const show = (value: boolean) => {
        visible = value; files.hidden = !value; up.hidden = !value
        browse.textContent = text(value ? "version_history" : "version_browse")
        const history = panel.querySelector<HTMLElement>(".version_entries"), map = panel.querySelector<HTMLElement>(":scope > .desk_map")
        if (history) history.hidden = value
        if (map) map.hidden = value
        const older = tools.querySelector<HTMLButtonElement>("[data-version-older]")
        if (older) older.hidden = value || !older.hasAttribute("data-available")
    }
    const load = async (path: string) => {
        request?.abort()
        const controller = new AbortController(), ticket = ++serial
        request = controller
        const timer = setTimeout(() => controller.abort(), 12000)
        status.textContent = text("version_loading"); up.disabled = true
        try {
            const entries = repository_tree(await repository_json(endpoint("tree", path), AbortSignal.any([signal, controller.signal])))
            if (signal.aborted || ticket !== serial) return
            const heading = document.createElement("p"); heading.textContent = `${commit.slice(0, 8)} /${path}`
            const list = document.createElement("ul")
            for (const entry of entries) {
                const li = document.createElement("li"), row = document.createElement(entry.kind === "commit" ? "span" : "a")
                row.textContent = entry.name + (entry.kind === "tree" ? "/" : "")
                if (row instanceof HTMLAnchorElement) {
                    row.href = endpoint(entry.kind === "tree" ? "tree" : "blob", path ? `${path}/${entry.name}` : entry.name).href
                    row.dataset.repositoryKind = entry.kind
                    row.dataset.repositoryPath = path ? `${path}/${entry.name}` : entry.name
                } else row.title = `${text("version_submodule")}: ${entry.hash}`
                li.append(row); list.append(li)
            }
            files.replaceChildren(heading, list); directory = path
            show(true)
            status.textContent = entries.length ? "" : text("version_directory_empty")
        } catch { if (!signal.aborted && ticket === serial) status.textContent = text("version_unavailable") }
        finally { clearTimeout(timer); if (ticket === serial) up.disabled = !directory }
    }
    const handler: typeof uri_handlers[number] = async (item, uri, current) => {
        let url: URL
        try { url = new URL(uri) } catch { return false }
        if (url.origin !== base.origin || url.pathname !== base.pathname.replace(/\/log$/, "/blob") || !git_oid.test(url.searchParams.get("ref") ?? "")) return false
        const path = url.searchParams.get("path")
        if (!path || path.startsWith("/") || /[\\\0]/.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) throw new Error("Invalid historical file path")
        const bytes = await repository_bytes(url, AbortSignal.any([signal, AbortSignal.timeout(12000)]), 16 * 1024 * 1024)
        if (!current || current()) await load_file(item, new Blob([new Uint8Array(bytes)]), path.split("/").pop()!, url.href, current)
        return true
    }
    uri_handlers.push(handler)
    signal.addEventListener("abort", () => { request?.abort(); const index = uri_handlers.indexOf(handler); if (index >= 0) uri_handlers.splice(index, 1) }, { once: true })
    browse.addEventListener("click", () => { if (visible) show(false); else void load("") }, { signal })
    up.addEventListener("click", () => { void load(directory.split("/").slice(0, -1).join("/")) }, { signal })
    files.addEventListener("click", event => {
        const link = (event.target as Element).closest<HTMLAnchorElement>("a[data-repository-path]")
        if (!link) return
        event.preventDefault()
        if (link.dataset.repositoryKind === "tree") { void load(link.dataset.repositoryPath!); return }
        const existing = state.desk?.hasAttribute("data-fixed") ? state.focused ?? state.windows[0] : undefined
        if (existing && is_dirty(existing)) { status.textContent = text("unsaved"); return }
        const item = new_window()
        if (item) { focus_window(item); void open_source(item, link.href) }
    }, { signal })
    return next => {
        if (next === undefined) { show(visible); return }
        commit = next; serial++; request?.abort(); directory = ""; status.textContent = ""; files.replaceChildren(); show(false)
        browse.disabled = !git_oid.test(commit)
        for (const head of panel.querySelectorAll<HTMLElement>(".desk_side_item_head")) {
            head.toggleAttribute("data-focused", head.closest<HTMLElement>("[data-entry-id]")?.dataset.entryId === commit)
        }
    }
}
