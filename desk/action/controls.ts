import type { desk_window } from "../index.ts"
import { bind_fullscreen } from "./fullscreen.ts"
const cleanups = new WeakMap<desk_window, () => void>()
export function dispose_window_controls(item: desk_window): void { cleanups.get(item)?.(); cleanups.delete(item) }

// These controls belong to the window, so changing its viewer or mode keeps the preference.
export function bind_window_controls(item: desk_window): void {
    dispose_window_controls(item)
    const dispose_fullscreen = bind_fullscreen(item)
    cleanups.set(item, dispose_fullscreen)
}
