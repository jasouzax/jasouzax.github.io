/** Page presets use ordinary desk windows and the same live split graph as manual work. */
import { state, focus_window } from "./index.ts"
import { set_sources } from "./plugin/flow.ts"
import { load_file, open_source, render_window } from "./window/index.ts"
import { filesystem_initialized } from "./fs/opfs.ts"
import { make_fs } from "./fs/vfs.ts"
import { computes_initialized } from "./menu/computes.ts"
export function init_workflow(desk: HTMLElement): void {
    const [parent, child, merged] = [...desk.querySelectorAll<HTMLElement>(":scope > .desk_wbox")].map(element => state.windows.find(item => item.el === element)!)
    if (!parent || !child) return
    if (desk.dataset.workflow === "pdf-merge" && merged) {
        set_sources(merged, [parent, child]); render_window(merged)
    }
    if (desk.dataset.workflow?.startsWith("image-") || desk.dataset.workflow?.startsWith("video-") || desk.dataset.workflow?.startsWith("audio-")) {
        // Static defaults remain selected until users choose a different format.
        child.mode = desk.dataset.workflow.endsWith("editor") || desk.dataset.workflow.endsWith("trimmer") ? "edit" : "view"
        render_window(child)
    }
    const language = desk.dataset.environment
    if (language !== "python" && language !== "c") return
    child.development = language; child.picks = { mime: false, mode: true, own: false }; child.mode = "view"
    const path = `/tmp/code.${language === "python" ? "py" : "c"}`
    const source = language === "python" ? 'print("Hello, world!")\n' : '#include <stdio.h>\nint main(void) { printf("Hello, world!\\n"); return 0; }\n'
    const current = () => state.desk === desk && desk.isConnected && parent.el.isConnected && child.el.isConnected && state.windows.includes(parent) && state.windows.includes(child)
    void (async () => {
        await filesystem_initialized()
        await computes_initialized()
        if (!current()) return
        const fs = make_fs(() => [])
        await fs.write(path, source)
        if (!current()) return
        await open_source(parent, `file://${path}`)
        if (!current()) return
        parent.mode = "edit"; render_window(parent); focus_window(parent)
    })().catch(async error => {
        if (!current()) return
        await load_file(parent, new Blob([source], { type: "text/plain" }), path.split("/").pop()!, path)
        child.error = String(error); render_window(child)
    })
}
