/** Run genuine Pyodide CPython or LLVM Clang through the existing isolated worker kernel. */
import type { desk_window } from "../index.ts"
import { latest_bytes, subscribe_edits } from "../plugin/flow.ts"
import { filesystem_initialized } from "../fs/opfs.ts"
import { make_fs } from "../fs/vfs.ts"
import { start_process, kill, kernel, type proc } from "../kernel/process.ts"
export function development_body(item: desk_window, signal: AbortSignal): HTMLElement {
    const parent = item.parent!, language = item.development!, root = document.createElement("div"), output = document.createElement("pre"), status = document.createElement("p"), run = document.createElement("button")
    root.className = "desk_development"; output.setAttribute("role", "log"); status.setAttribute("role", "status")
    run.type = "button"; run.textContent = "Run"; root.append(run, status, output)
    let timer: ReturnType<typeof setTimeout> | undefined, process: proc | undefined, revision = 0
    const stop = () => { if (process) { kill(process.pid); kernel.table.delete(process.pid); process = undefined } }
    const execute = async () => {
        const current = ++revision; stop(); output.textContent = ""; status.textContent = "Running…"
        try {
            await filesystem_initialized()
            const bytes = latest_bytes(parent), source = bytes ? new TextDecoder().decode(bytes) : await parent.file!.text()
            if (signal.aborted || current !== revision) return
            const fs = make_fs(() => []), path = `/tmp/code.${language === "python" ? "py" : "c"}`
            await fs.write(path, source)
            if (signal.aborted || current !== revision) return
            process = start_process(language === "python" ? ["python3", path] : ["sh", "-c", "clang /tmp/code.c -o /tmp/code.wasm && /tmp/code.wasm"], { root: true, cwd: "/tmp", env: { PATH: "/bin", HOME: "/home/user", PYTHONUNBUFFERED: "1" } })
            const active = process
            const write = (text: string) => { if (!signal.aborted && current === revision) output.textContent = (output.textContent + text).slice(-400000) }
            for (const entry of active.screen) write(entry.text)
            active.listeners.add(write)
            const deadline = setTimeout(() => kill(active.pid, 124), 120000)
            const code = await active.done
            clearTimeout(deadline); active.listeners.delete(write); kernel.table.delete(active.pid)
            if (!signal.aborted && current === revision) status.textContent = `Exited ${code}`
        } catch (error) { if (!signal.aborted && current === revision) status.textContent = String(error) }
    }
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => void execute(), 600) }
    const unsubscribe = subscribe_edits(parent, schedule)
    run.addEventListener("click", () => { clearTimeout(timer); void execute() })
    signal.addEventListener("abort", () => { ++revision; clearTimeout(timer); stop(); unsubscribe() }, { once: true })
    void execute(); return root
}
