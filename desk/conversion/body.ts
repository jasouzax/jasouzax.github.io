/** Owns a child's derived resource; aborted/failed runs cannot publish stale bytes. */
import { text, type desk_window } from "../index.ts"
import { latest_bytes, subscribe_edits, forget_edits } from "../plugin/flow.ts"
import { render_window } from "../window/index.ts"
import { available_converters } from "./index.ts"
import { route, execute, type Converter } from "./graph.ts"
import { merge_pdfs } from "./pdf.ts"
const outputs = new WeakMap<desk_window, { source: Blob, bytes: Uint8Array | null, key: string, output: Blob, inputs: unknown[] }>()
export function conversion_body(item: desk_window, signal: AbortSignal): HTMLElement | null {
    const parent = item.parent!, source = parent.file, bytes = latest_bytes(parent)
    signal.addEventListener("abort", subscribe_edits(parent, () => render_window(item)), { once: true })
    const sources = item.sources || [], inputs = sources.flatMap(input => [input.file, latest_bytes(input), input.mime])
    for (const input of sources) if (input !== parent) signal.addEventListener("abort", subscribe_edits(input, () => render_window(item)), { once: true })
    const key = JSON.stringify([parent.mime, parent.path, parent.mode, item.mime, item.conversion ?? {}]), cached = outputs.get(item)
    if (source && cached?.source === source && cached.bytes === bytes && cached.key === key && inputs.length === cached.inputs.length && inputs.every((value, i) => value === cached.inputs[i])) { item.file ??= cached.output; return null }
    item.file = null; item.commit = null; item.save = null; item.path = ""
    forget_edits(item)
    const box = document.createElement("div")
    box.className = "desk_preview desk_wbox_body_none"; box.setAttribute("role", "status")
    box.textContent = !source ? "Waiting for parent data…" : "Converting…"
    delete item.el.dataset.converted
    if (item.conversion?._merge_missing) { box.textContent = "A merge input was closed. Open a new merge workflow."; return box }
    if (!source) return box
    if (sources.length && sources.some(input => !input.file || input.mime !== "application/pdf")) { box.textContent = "Drop or upload a PDF in each input window."; return box }
    let path: Converter[] = []
    const task = (async () => {
        const edges = await available_converters({ mime: parent.mime, path: parent.path, mode: parent.mode })
        signal.throwIfAborted()
        const selected = route(edges, parent.mime, item.mime)
        if (!selected) throw new Error(text("conversion_unavailable").replace("{from}", parent.mime).replace("{to}", item.mime))
        path = selected
        const input = sources.length ? await merge_pdfs(sources.map(input => {
            const bytes = latest_bytes(input)
            return bytes ? new Blob([new Uint8Array(bytes)], { type: input.mime }) : input.file!
        }), signal) : bytes ? new Blob([new Uint8Array(bytes)], { type: parent.mime }) : source
        return execute(path, input, item.conversion ?? {}, signal)
    })()
    void task.then(output => {
        if (signal.aborted) return
        outputs.set(item, { source, bytes, key, output, inputs })
        item.file = output
        const suffix = item.mime === "application/pdf" && item.conversion?.pdf_pages ? "-pages-" + item.conversion.pdf_pages.replace(/[^0-9,-]/g, "") : ""
        item.name = path.length ? parent.name.replace(/\.[^.]+$/, "") + suffix + "." + path.at(-1)!.extension : parent.name
        item.mode ||= /^(text\/|application\/(?:.*json|.*xml|javascript|typescript|x-sh|x-yaml|sql)$)/.test(item.mime) ? "edit" : "view"
        item.el.dataset.converted = path.map(edge => edge.id).join(",")
        render_window(item)
    }).catch(error => { if (!signal.aborted) box.textContent = `Conversion failed: ${String(error)}` })
    return box
}
