import { option_button, option_group } from "../options.ts"
/* Explicitly saved, browser-local desktop groups. Temporary desks never write snapshots. */
import { state, text, close_window, new_window, working_directory } from "../../index.ts"
import { is_dirty } from "../../plugin/flow.ts"
import { register_map_resources } from "../map.ts"
import { register_navigation_guard } from "../../site/navigation.ts"
import { capture_desktop, desktop_signature, prepare_desktop, restore_desktop } from "./snapshot.ts"
import { list_desktops, read_desktop, write_desktop, delete_desktop, Desktop_Conflict } from "./store.ts"
import { valid_desktop_name, type Saved_Desktop, type Desktop_Snapshot } from "./model.ts"

function element<K extends keyof HTMLElementTagNameMap>(tag: K, class_name = "", value = ""): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag); node.className = class_name; node.textContent = value; return node
}
type Active = { id: string, name: string, revision: number, signature: string, conflicted: boolean, ids: Set<number>, baseline?: Desktop_Snapshot, mapping?: Map<number, number> }
class Unsupported_Desktop extends Error {}
export function init_desktop_groups(desk: HTMLElement, panel: HTMLElement, windows: HTMLElement, options: HTMLElement): () => void {
    const abort = new AbortController(), signal = abort.signal, original_cwd = working_directory()
    const key = `jazu_desktop:${location.pathname}`
    const tools = element("form", "desktop_group_tools"), input = element("input"), status = element("p", "desktop_group_status"), groups = element("div", "desktop_group_list")
    status.setAttribute("role", "status"); input.maxLength = 80; input.name = "desktop_name"; input.setAttribute("aria-label", text("desktop_name")); input.placeholder = text("desktop_name")
    const actions = option_group("Desktop"), actions_row = actions.querySelector<HTMLElement>(".desk_option_buttons")!
    input.title = text("desktop_temporary")
    tools.append(option_group(text("desktop_name"), input), actions); options.append(tools, status); panel.prepend(groups)
    let renaming = ""
    let active: Active | null = null, records: Saved_Desktop[] = [], busy = false, suspended = false, touched = false, timer = 0
    let writing: Promise<void> = Promise.resolve(), drawing = new AbortController(), channel: BroadcastChannel | undefined
    const controls: HTMLButtonElement[] = []
    const live = () => !signal.aborted && state.desk === desk && desk.isConnected
    const remember = (id: string | null) => { try { id ? sessionStorage.setItem(key, id) : sessionStorage.removeItem(key) } catch { /* storage denial must not destroy a live desk */ } }
    const fail = (error: unknown) => { if (live()) status.textContent = text(error instanceof Desktop_Conflict ? "desktop_conflict" : error instanceof Unsupported_Desktop ? "desktop_unsupported" : (error as DOMException)?.name === "ConstraintError" ? "desktop_exists" : "desktop_storage_error") }
    const announce = () => { try { channel?.postMessage("changed") } catch { /* other tabs can refresh explicitly */ } }
    const button = (parent: HTMLElement, label: string, action: string, run: () => void, event_signal = signal): HTMLButtonElement => {
        const node = option_button(label, ({ save: "save", leave: "delete", refresh: "refresh", create: "window", open: "view", delete: "delete" } as Record<string, string>)[action] || "window"); node.dataset.desktopAction = action
        node.addEventListener("click", run, { signal: event_signal }); (parent === tools ? actions_row : parent).append(node); return node
    }
    const enabled = () => {
        controls.forEach(node => node.disabled = busy)
        input.disabled = busy; save.disabled = leave.disabled = busy || !active
        for (const node of groups.querySelectorAll<HTMLButtonElement>("button")) node.disabled = busy
    }
    const snapshot_of = (group: Active): Desktop_Snapshot => {
        const snapshot = capture_desktop(group.ids)
        if (!group.baseline || !group.mapping) return snapshot
        let next = Math.max(0, ...group.baseline.windows.map(item => item.id), ...group.mapping.values())
        for (const item of snapshot.windows) if (!group.mapping.has(item.id)) group.mapping.set(item.id, ++next)
        const mapped = (id: number) => group.mapping!.get(id)!
        return { cwd: snapshot.cwd, windows: [...group.baseline.windows, ...snapshot.windows.map(item => ({ ...item, id: mapped(item.id), parent: item.parent ? mapped(item.parent) : null, sources: item.sources?.map(mapped) }))], layout: { ...snapshot.layout, rows: [...group.baseline.layout.rows, ...snapshot.layout.rows.map(row => row.map(mapped))], focused: snapshot.layout.focused ? mapped(snapshot.layout.focused) : null, maximized: null } }
    }
    const paint = () => {
        if (!live()) return
        const focused = document.activeElement as HTMLElement | null
        drawing.abort(); drawing = new AbortController()
        for (const node of groups.querySelectorAll<HTMLElement>(".desk_window_entry")) if (!node.parentElement?.closest(".desk_window_entry")) windows.append(node)
        groups.replaceChildren(...records.map(record => {
            const article = element("article", "desk_side_item desktop_group"), box = element("details", "desk_side_item_box"), head = element("summary", "desk_side_item_head"), body = element("div", "desk_side_item_body"), list = element("ul", "desk_side_item_sub")
            article.toggleAttribute("data-desktop-selected", options.dataset.desktopSelection === record.id); article.dataset.desktopId = record.id; article.dataset.kind = "post"; box.open = record.id === active?.id || renaming === record.id
            head.toggleAttribute("data-selected", options.dataset.desktopSelection === record.id)
            const icon = element("span", "desk_side_item_icon", state.data?.icons?.window || ""); icon.setAttribute("aria-hidden", "true")
            const title = element("h3", "desk_side_item_name", record.name); head.append(icon, title)
            if (renaming === record.id) {
                const field = element("input", "desk_item_rename"); field.value = record.name; field.maxLength = 80; field.setAttribute("aria-label", "Rename desktop"); title.replaceChildren(field)
                let done = false
                const finish = (cancel = false) => {
                    if (done) return; done = true; renaming = ""
                    if (cancel || !valid_desktop_name(field.value)) { paint(); return }
                    const name = field.value.trim()
                    perform(async () => {
                        await flush(); const current = await read_desktop(record.id); const saved = await write_desktop(record.id, name, current, current.revision)
                        if (active?.id === record.id) { active.name = saved.name; active.revision = saved.revision }
                        status.textContent = text("desktop_saved").replace("{name}", saved.name)
                        announce(); await refresh()
                    })
                }
                field.addEventListener("click", event => event.stopPropagation(), { signal: drawing.signal })
                field.addEventListener("keydown", event => { event.stopPropagation(); if (["Enter", "Escape"].includes(event.key)) { event.preventDefault(); finish(event.key === "Escape") } }, { signal: drawing.signal })
                field.addEventListener("blur", () => finish(), { signal: drawing.signal })
                queueMicrotask(() => { if (field.isConnected) { field.focus(); field.select() } })
            }
            const actions = element("div", "desk_side_item_tool")
            button(actions, "Rename", "rename", () => { renaming = record.id; paint() }, drawing.signal)
            button(actions, text("desktop_open"), "open", () => perform(() => open(record.id)), drawing.signal)
            button(actions, text("desktop_delete"), "delete", () => perform(async () => {
                if (!confirm(text("desktop_delete_confirm"))) return
                await writing; await delete_desktop(record.id, active?.id === record.id ? active.revision : record.revision)
                if (active?.id === record.id) { active = null; remember(null); delete desk.dataset.desktopGroup; status.textContent = text("desktop_temporary") }
                announce(); await refresh()
            }), drawing.signal)
            head.addEventListener("click", event => {
                if ((event.target as Element).closest("input")) return
                event.preventDefault(); options.dataset.desktopSelection = record.id
                if (active?.id === record.id) paint(); else perform(() => open(record.id))
            }, { signal: drawing.signal })
            head.addEventListener("dragover", event => { if (event.dataTransfer?.types.includes("application/x-jazu-window")) { event.preventDefault(); event.dataTransfer.dropEffect = "move" } }, { signal: drawing.signal })
            head.addEventListener("drop", event => {
                const id = Number(event.dataTransfer?.getData("application/x-jazu-window")); if (!state.windows.some(item => item.id === id)) return
                event.preventDefault(); event.stopPropagation()
                perform(async () => {
                    await flush()
                    const ids = new Set([id]); let changed = true
                    while (changed) { changed = false; for (const item of state.windows) if (item.parent && ids.has(item.parent.id) && !ids.has(item.id)) { ids.add(item.id); changed = true } }
                    if (active?.id === record.id) ids.forEach(id => active!.ids.add(id))
                    else {
                        const baseline = await read_desktop(record.id)
                        active = { id: record.id, name: baseline.name, revision: baseline.revision, signature: "", conflicted: false, ids, baseline, mapping: new Map() }
                    }
                    active.signature = ""; desk.dataset.desktopGroup = record.id; remember(record.id); await flush(); await refresh()
                })
            }, { signal: drawing.signal })
            actions.hidden = true; body.classList.add("desktop_group_body")
            const live_ids = active?.id === record.id ? active.ids : new Set<number>()
            const live_saved = active?.id === record.id ? new Set(active.mapping ? active.mapping.values() : active.ids) : new Set<number>()
            for (const saved of record.windows) if (!live_saved.has(saved.id)) {
                const li = element("li"), node = element("article", "desk_side_item desktop_saved_window"), details = element("details", "desk_side_item_box"), summary = element("summary", "desk_side_item_head")
                node.dataset.savedWindowId = String(saved.id); summary.append(element("span", "desk_side_item_icon", saved.icon || state.data?.icons?.window || ""), element("h3", "desk_side_item_name", saved.name || saved.path || text("new_window")))
                summary.addEventListener("click", event => { event.preventDefault(); perform(() => open(record.id)) }, { signal: drawing.signal }); details.append(summary); node.append(details); li.append(node); list.append(li)
            }
            for (const entry of [...windows.children] as HTMLElement[]) if (live_ids.has(Number(entry.dataset.windowId))) { const li = element("li"); li.append(entry); list.append(li) }
            if (!record.windows.length && !live_ids.size) body.textContent = "Drag windows here to keep them in this desktop."
            box.append(head, actions, body, list); article.append(box); return article
        }))
        enabled(); options.dispatchEvent(new Event("change"))
        if (focused?.isConnected && panel.contains(focused)) focused.focus({ preventScroll: true })
    }
    const refresh = async () => { const next = await list_desktops(); if (live()) { records = next; paint() } }
    const queue_snapshot = (group: Active, snapshot: Desktop_Snapshot, signature: string): Promise<void> => {
        writing = writing.catch(() => {}).then(async () => {
            if (group.conflicted) throw new Desktop_Conflict()
            if (group.signature === signature) return
            const record = await write_desktop(group.id, group.name, snapshot, group.revision)
            group.revision = record.revision; group.signature = signature
            if (live() && active === group) { status.textContent = text("desktop_saved").replace("{name}", group.name); announce(); await refresh() }
        }).catch(error => { if (error instanceof Desktop_Conflict) group.conflicted = true; fail(error); throw error })
        return writing
    }
    const flush = async () => {
        clearTimeout(timer)
        if (!active || suspended) return
        const signature = desktop_signature(active.ids)
        if (active.signature === signature) { await writing; return }
        let snapshot: Desktop_Snapshot
        try { snapshot = snapshot_of(active) }
        catch { throw new Unsupported_Desktop() }
        status.textContent = text("desktop_saving")
        await queue_snapshot(active, snapshot, signature)
    }
    const schedule = () => {
        if (!live() || !active || suspended || busy || active.signature === desktop_signature(active.ids)) return
        clearTimeout(timer); timer = window.setTimeout(() => { void flush().catch(() => {}) }, 250)
    }
    const perform = (job: () => Promise<void>) => {
        if (busy || !live()) return
        clearTimeout(timer); busy = true; enabled()
        void job().catch(fail).finally(() => { busy = false; if (live()) { enabled(); schedule() } })
    }
    const open = async (id: string, automatic = false) => {
        if (active) await flush()
        const record = await read_desktop(id), drafts = await prepare_desktop(record)
        if (!live() || automatic && touched) return
        if (!active && !automatic && state.windows.some(item => is_dirty(item) || item.dirty) && !confirm(text("desktop_replace_confirm"))) return
        suspended = true
        try {
            await restore_desktop(record, drafts, live)
            if (!live()) return
            active = { id: record.id, name: record.name, revision: record.revision, signature: desktop_signature(), conflicted: false, ids: new Set(state.windows.map(item => item.id)) }
            desk.dataset.desktopGroup = record.id; remember(record.id)
            status.textContent = text("desktop_saved").replace("{name}", record.name); await refresh()
        } finally { suspended = false }
    }
    const create = button(tools, text("desktop_create"), "create", () => perform(async () => {
        await flush()
        const automatic_name = !input.value.trim()
        if (automatic_name) { let n = 1; while (records.some(record => record.name === `Desktop ${n}`)) n++; input.value = `Desktop ${n}` }
        if (!valid_desktop_name(input.value)) { status.textContent = text("desktop_invalid_name"); return }
        let snapshot: Desktop_Snapshot
        try { snapshot = capture_desktop(automatic_name ? new Set() : undefined) } catch { status.textContent = text("desktop_unsupported"); return }
        const ids = new Set(snapshot.windows.map(item => item.id)), signature = desktop_signature(ids), name = input.value.trim()
        status.textContent = text("desktop_saving")
        await writing.catch(() => {})
        const record = await write_desktop(crypto.randomUUID(), name, snapshot, 0)
        if (!live()) return
        writing = Promise.resolve()
        active = { id: record.id, name: record.name, revision: record.revision, signature, conflicted: false, ids }
        desk.dataset.desktopGroup = record.id; options.dataset.desktopSelection = record.id; remember(record.id); input.value = ""
        renaming = automatic_name ? record.id : ""
        status.textContent = text("desktop_saved").replace("{name}", name); announce(); await refresh()
    }))
    create.hidden = true
    const save = button(tools, text("desktop_save"), "save", () => perform(flush))
    const leave = button(tools, text("desktop_leave"), "leave", () => perform(async () => {
        await flush(); active = null; remember(null); delete desk.dataset.desktopGroup; suspended = true
        try { for (const item of [...state.windows]) close_window(item); desk.dataset.cwd = original_cwd; new_window() }
        finally { suspended = false }
        status.textContent = text("desktop_temporary"); await refresh()
    }))
    controls.push(create, save, leave, button(tools, text("desktop_refresh"), "refresh", () => perform(refresh)))
    tools.addEventListener("submit", event => { event.preventDefault(); create.click() }, { signal })
    for (const event of ["input", "change", "jazu:desk:change", "jazu:window-audio"]) document.addEventListener(event, schedule, { signal, capture: event === "jazu:window-audio" })
    for (const event of ["pointerdown", "keydown", "input"]) document.addEventListener(event, () => { touched = true }, { signal, capture: true })
    document.addEventListener("visibilitychange", () => { if (document.hidden && !busy) void flush().catch(() => {}) }, { signal })
    addEventListener("beforeunload", event => {
        if (busy || active && active.signature !== desktop_signature(active.ids)) { event.preventDefault(); event.returnValue = "" }
    }, { signal })
    register_navigation_guard(async () => {
        if (busy) return false
        try { await flush(); return true } catch { return false }
    }, signal)
    document.addEventListener("click", event => {
        const link = (event.target as Element).closest?.('a[href^="desktop:"]')
        if (!link) return
        event.preventDefault(); event.stopImmediatePropagation(); perform(() => open(link.getAttribute("href")!.slice(8)))
    }, { signal, capture: true })
    register_map_resources(() => ({
        nodes: records.map(record => ({ id: `desktop:${record.id}`, name: record.name, link: `desktop:${record.id}`, active: record.id === active?.id })),
        edges: active ? state.windows.filter(item => active!.ids.has(item.id) && !item.parent).map(item => ({ from: `desktop:${active!.id}`, to: `window:${item.id}` })) : [],
    }), signal)
    panel.addEventListener("jazu:map-open-desktop", event => { const id = (event as CustomEvent<string>).detail; perform(async () => { await open(id); document.dispatchEvent(new CustomEvent("jazu:map-desktop-opened", { detail: { id, name: records.find(record => record.id === id)?.name || id } })) }) }, { signal })
    try { channel = new BroadcastChannel("jazu_desktops"); channel.onmessage = () => { void refresh().catch(fail) } } catch { /* Refresh remains available without cross-tab notifications. */ }
    document.addEventListener("jazu:windows:drawn", paint, { signal })
    enabled()
    void refresh().then(async () => {
        let id: string | null = null; try { id = sessionStorage.getItem(key) } catch { /* local-only fallback */ }
        if (id && !touched) { busy = true; enabled(); try { await open(id, true) } finally { busy = false; if (live()) enabled() } }
    }).catch(fail)
    return () => {
        // Capture before index.ts disposes windows; serialize after any earlier transaction.
        if (active && !suspended && active.signature !== desktop_signature(active.ids)) {
            try { void queue_snapshot(active, snapshot_of(active), desktop_signature(active.ids)).catch(() => {}) } catch { /* Failed snapshots never replace the previous record. */ }
        }
        clearTimeout(timer); abort.abort(); drawing.abort(); channel?.close()
        if (windows.parentElement !== panel) panel.append(windows)
        tools.remove(); status.remove(); groups.remove()
    }
}
