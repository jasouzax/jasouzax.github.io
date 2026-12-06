/** Resource-dependent window actions keep their bindings while viewers change. */
import type { desk_window } from "../index.ts"
import { bind_volume } from "./volume.ts"
import { download_window } from "./download.ts"
import { save_window, sync_save } from "./save.ts"

const cleanups = new WeakMap<desk_window, () => void>()

export function dispose_specific_actions(item: desk_window): void {
    cleanups.get(item)?.()
    cleanups.delete(item)
}

export function bind_specific_actions(item: desk_window): void {
    dispose_specific_actions(item)
    const controller = new AbortController(), signal = controller.signal
    const dispose_volume = bind_volume(item)
    item.el.addEventListener("click", event => {
        const target = event.target as Element
        if (target.closest(".desk_wbox_head_download")) void download_window(item)
        else if (target.closest(".desk_wbox_head_save")) void save_window(item)
    }, { signal })
    item.el.addEventListener("input", event => {
        if (!item.commit || (event.target as Element).closest(".desk_wbox_head") || item.dirty) return
        item.dirty = true
        sync_save(item)
    }, { signal })
    item.el.addEventListener("keydown", event => {
        if (!item.commit || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "s") return
        event.preventDefault()
        void save_window(item)
    }, { signal })
    cleanups.set(item, () => { controller.abort(); dispose_volume() })
}
