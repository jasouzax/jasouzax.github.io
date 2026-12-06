/* HTML resources use shared draft bytes in an opaque, script-free sandbox. */
import type { desk_window } from "../index.ts"
import { latest_bytes, subscribe_edits } from "../plugin/flow.ts"
import { html_preview } from "../../shared/html_preview.ts"

export function html_body(item: desk_window, signal: AbortSignal): HTMLElement {
    const box = document.createElement("div"), frame = document.createElement("iframe")
    box.className = "desk_preview"; frame.title = `HTML: ${item.name}`
    // No scripts, same-origin access, forms, popups or top navigation in uploaded HTML.
    frame.setAttribute("sandbox", "")
    box.append(frame)
    const update = (bytes: Uint8Array) => { if (!signal.aborted) frame.srcdoc = html_preview(new TextDecoder().decode(bytes), item.path || item.el.dataset.resourceBase || "", location.origin) }
    signal.addEventListener("abort", subscribe_edits(item, update), { once: true })
    void item.file!.arrayBuffer().then(buffer => update(latest_bytes(item) ?? new Uint8Array(buffer)))
    return box
}
