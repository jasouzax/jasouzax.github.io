/* Native applications occupy ordinary desk slots; IPC receives rectangles only after browser layout settles. */
import { state, new_window, close_window, refresh_tab, type desk_window } from "../index.ts"
import { render_window } from "../window/index.ts"
import type { Desktop_Request, Native_Window } from "../../shared/host/desktop.ts"
import { native_text } from "./text.ts"

type Entry = { item: desk_window, body: HTMLElement, visible: boolean, rect: string, title: string }
export function native_windows(request: <T>(value: Desktop_Request) => Promise<T>): () => void {
    if (!state.desk || state.desk.hasAttribute("data-fixed")) return () => {}
    const entries = new Map<string, Entry>()
    let active = true, busy = false, again = false, frame = 0, focus: number | null = null, requested_focus: number | null = null
    const report = (entry: Entry | undefined, error: unknown) => { if (entry) entry.body.textContent = error instanceof Error ? error.message : native_text("unavailable") }
    const observe = new ResizeObserver(() => schedule())
    const remove = (id: string, entry: Entry) => { observe.unobserve(entry.body); delete entry.item.native; close_window(entry.item); entries.delete(id) }
    const sync = async (discover: boolean) => {
        if (!active || document.hidden) return
        if (busy) { again = true; return }
        busy = true
        try {
            if (discover) {
                const windows = await request<Native_Window[]>({ op: "windows" })
                if (!active) return
                const ids = new Set(windows.map(item => item.id))
                for (const [id, entry] of entries) if (!ids.has(id)) remove(id, entry)
                for (const value of windows.slice(0, 64)) {
                    let entry = entries.get(value.id)
                    if (entry && !state.windows.includes(entry.item)) { observe.unobserve(entry.body); entries.delete(value.id); entry = undefined }
                    if (!entry) {
                        const item = new_window()
                        if (!item) continue
                        const body = document.createElement("div"); body.className = "desk_wbox_body_none"; body.dataset.nativeSlot = value.id
                        const label = document.createElement("p"); label.textContent = value.app || native_text("application"); body.append(label)
                        const activate = document.createElement("button"); activate.type = "button"; activate.textContent = native_text("focus_application")
                        activate.addEventListener("click", () => { void request({ op: "focus", id: value.id }).catch(error => report(entries.get(value.id)!, error)) }); body.append(activate)
                        item.native = { id: value.id, body, focus: () => { requested_focus = item.id; schedule() }, close: () => request<void>({ op: "window_close", id: value.id }) }
                        item.mime = "application/x-native-window"; item.mode = "view"
                        entry = { item, body, visible: true, rect: "", title: "" }; entries.set(value.id, entry)
                        item.el.addEventListener("jazu:native:error", event => report(entry!, (event as CustomEvent).detail))
                        render_window(item); observe.observe(body)
                    }
                    const title = value.title || value.app
                    if (entry.title !== title) { entry.title = title; entry.item.name = title; refresh_tab(entry.item) }
                }
            }
            for (const [id, entry] of entries) {
                if (!active) return
                if (!state.windows.includes(entry.item)) { observe.unobserve(entry.body); entries.delete(id); continue }
                const body = entry.body, bounds = body.getBoundingClientRect()
                const overlay = matchMedia("(orientation: portrait)").matches && document.getElementById("head_menu")?.hasAttribute("open")
                const visible = !overlay && !entry.item.el.hidden && body.checkVisibility() && bounds.width >= 1 && bounds.height >= 1 && bounds.bottom > 0 && bounds.right > 0 && bounds.top < window.innerHeight && bounds.left < window.innerWidth
                try {
                    if (visible !== entry.visible) {
                        await request({ op: "window_visible", id, visible }); entry.visible = visible; entry.rect = ""
                        if (!active) { if (!visible) await request({ op: "window_visible", id, visible: true }); return }
                        if (visible && state.focused === entry.item) requested_focus = entry.item.id
                    }
                    if (!visible) continue
                    const rect = { x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) }, key = JSON.stringify([rect, window.screenX, window.screenY, window.devicePixelRatio])
                    if (key !== entry.rect) { await request({ op: "project", id, rect }); entry.rect = key }
                } catch (error) { if (active) report(entry, error) }
            }
            if (active && state.focused?.native && entries.get(state.focused.native.id)?.visible && (state.focused.id !== focus || state.focused.id === requested_focus)) {
                await request({ op: "focus", id: state.focused.native.id }); requested_focus = null
            }
            focus = state.focused?.id ?? null
        } catch (error) { if (active) console.error("Native windows:", error) }
        finally { busy = false; if (again) { again = false; schedule() } }
    }
    function schedule() { if (active && !frame) frame = requestAnimationFrame(() => { frame = 0; void sync(false) }) }
    const discover = () => { void sync(true) }
    const timer = window.setInterval(discover, 1500)
    document.addEventListener("jazu:desk:change", schedule)
    document.addEventListener("visibilitychange", discover)
    document.addEventListener("toggle", schedule, true)
    window.addEventListener("resize", schedule); window.addEventListener("scroll", schedule, true)
    discover()
    return () => {
        active = false; clearInterval(timer); cancelAnimationFrame(frame); observe.disconnect()
        document.removeEventListener("jazu:desk:change", schedule); document.removeEventListener("visibilitychange", discover)
        document.removeEventListener("toggle", schedule, true)
        window.removeEventListener("resize", schedule); window.removeEventListener("scroll", schedule, true)
        for (const [id, entry] of entries) { if (!entry.visible) void request({ op: "window_visible", id, visible: true }).catch(console.error); remove(id, entry) }
    }
}
