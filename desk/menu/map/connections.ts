/** Map ports perform real resource operations; decorative lines are not treated as process wiring. */
import { state, arrange, type desk_window } from "../../index.ts"
import { render_window } from "../../window/index.ts"
import { adopt } from "../../plugin/flow.ts"
import { compare_windows } from "../windows.ts"
import { kernel } from "../../kernel/process.ts"
const pipes = new Map<string, () => void>()
export function connect_flow(from: string, to: string, kind: string): void {
    const source = state.windows.find(item => `window:${item.id}` === from), target = state.windows.find(item => `window:${item.id}` === to)
    const a = /^pid:(\d+)$/.exec(from), b = /^pid:(\d+)$/.exec(to)
    if (a && b) {
        if (a[1] === b[1]) throw new Error("A process cannot pipe into itself")
        const visited = new Set([to]); let changed = true
        while (changed) { changed = false; for (const edge of process_connections()) if (visited.has(edge.from) && !visited.has(edge.to)) { visited.add(edge.to); changed = true } }
        if (visited.has(from)) throw new Error("A process pipe cannot contain a cycle")
        const producer = kernel.table.get(Number(a[1])), consumer = kernel.table.get(Number(b[1]))
        if (!producer?.running || !consumer?.running || consumer.stdin.ended) throw new Error("Choose two running processes")
        const key = `${from}:${to}`; pipes.get(key)?.()
        const forward = (chunk: string, error: boolean) => { if (!error && consumer.running) consumer.stdin.write(chunk) }
        const remove = () => { producer.listeners.delete(forward); producer.exit_listeners.delete(end); consumer.exit_listeners.delete(remove); pipes.delete(key) }
        // A child can inherit a terminal stream. Deliver EOF once without closing its parent shell's input.
        const end = () => { consumer.stdin.eof(); remove() }
        producer.listeners.add(forward); producer.exit_listeners.add(end); consumer.exit_listeners.add(remove); pipes.set(key, remove)
        return
    }
    if (!source || !target || source === target) throw new Error("Connect window output to window input, or process stdout to stdin")
    if (state.desk?.hasAttribute("data-fixed")) throw new Error("This desktop has a fixed flow")
    for (let parent: desk_window | null = source; parent; parent = parent.parent) if (parent === target) throw new Error("A window flow cannot contain a cycle")
    if (kind === "compare") { if (!compare_windows(source, target)) throw new Error("Both windows need a comparable file"); return }
    if (!source.file) throw new Error("Open a source file first")
    if (kind !== "clone" && (!target.mime || target.mime === source.mime)) throw new Error("Choose a different destination MIME type for conversion")
    adopt(source, target)
    if (kind === "clone") { target.picks = { own: false, mime: false, mode: true }; target.mime = source.mime; target.mode = source.mode }
    else target.picks = { own: false, mime: true, mode: true }
    render_window(target); arrange()
}
export function process_connections(): { from: string, to: string, text: string }[] {
    return [...pipes.keys()].map(key => { const parts = key.split(":"); return { from: `pid:${parts[1]}`, to: `pid:${parts[3]}`, text: "stdout → stdin" } })
}
export function disconnect_processes(): void { for (const remove of [...pipes.values()]) remove() }
