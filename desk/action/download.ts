/* Download the current rendered document without choosing or changing a filesystem destination. */
import type { desk_window } from "../index.ts"
import { state, text } from "../index.ts"
import { document_of } from "../plugin/flow.ts"
import { head_part } from "../window/head.ts"
const pending = new WeakSet<desk_window>()
function downloadable(item: desk_window): boolean {
    return !item.native && item.pid === null && !item.error && !item.problem && item.mime !== "inode/directory" && Boolean(item.commit || item.file || document_of(item).file)
}
export function sync_download(item: desk_window): void {
    const button = head_part<HTMLButtonElement>(item, ".desk_wbox_head_download")
    if (button) button.disabled = !downloadable(item) || pending.has(item)
}
export async function download_window(item: desk_window): Promise<void> {
    if (!downloadable(item) || pending.has(item)) return
    pending.add(item); sync_download(item)
    try {
        const file = item.commit ? await item.commit() : item.file || document_of(item).file
        if (!file || !item.el.isConnected || item.error || item.problem) return
        const mime = file.type || item.mime, extensions = state.data?.mimes.find(info => info.mime === mime)?.extensions || []
        let name = item.name || document_of(item).name || "download"
        if (extensions.length && !/\.[^.]+$/.test(name)) name += "." + extensions[0].replace(/^\./, "")
        const url = URL.createObjectURL(file), link = document.createElement("a")
        link.href = url; link.download = name; document.body.append(link); link.click(); link.remove()
        setTimeout(() => URL.revokeObjectURL(url), 30000)
    } catch {
        item.el.dispatchEvent(new CustomEvent("jazu:download-error", { detail: text("files_failed") }))
    } finally { pending.delete(item); sync_download(item) }
}
