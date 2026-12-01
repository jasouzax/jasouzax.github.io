/*
 * The Pi's terminal inside the desk: a kernel program that only relays bytes between a terminal window and a pty of the Pi.
 *
 * Entities
 *   server_programs   { server_sh }: the byte relay registered by the kernel; /server does not load the WASM registry
 * Scope
 *   Same streams as host_sh (desk_host.ts): the window sends keystrokes, the Pi's line discipline turns Ctrl+C into SIGINT.
 */
import type { proc_api, program } from "../kernel/types.ts"
import { owner_link, owner_network } from "./owner.ts"
import { open_pty_session, type Pty_Session } from "./pty.ts"
import { Terminal_Control, type Network_Command } from "./terminal_control.ts"

export const server_shell_uri = "server:sh"

async function server_sh(api: proc_api): Promise<number> {
    const main = owner_link(), network = owner_network()
    if (!main || !main.connected || !main.online) { api.stderr.write("The server is offline.\r\n"); return 1 }
    type Entry = { session: Pty_Session | null, control: Terminal_Control, pending: string, dropped: boolean }
    const entries = new Map<string, Entry>()
    let active = main.node || "personal", previous = active, size: [number, number] = [80, 24], muted = false, closed = false, foreground: Pty_Session | null = null
    let resolve!: (code: number) => void
    const result = new Promise<number>(done => { resolve = done })
    const finish = (code: number) => { if (closed) return; closed = true; foreground?.close(); for (const entry of entries.values()) entry.session?.close(); resolve(code) }
    const flush = (entry: Entry) => { if (entry.dropped) api.stdout.write("\r\n[Older inactive terminal output was truncated]\r\n"); api.stdout.write(entry.pending); entry.pending = ""; entry.dropped = false }
    const attach = async (id: string, cwd?: string): Promise<Entry> => {
        const existing = entries.get(id)
        if (existing) return existing
        const link = network?.list().some(node => node.id === id) ? await network.connect(id) : id === main.node ? main : null
        if (!link || closed) throw new Error(`Server ${id} is offline`)
        const entry: Entry = { session: null, control: new Terminal_Control(), pending: "", dropped: false }
        entries.set(id, entry)
        entry.session = open_pty_session(link, size[0], size[1], chunk => {
            const text = entry.control.output(chunk)
            if (active === id && !muted) api.stdout.write(text)
            else { const pending = entry.pending + text; entry.dropped ||= pending.length > 65536; entry.pending = pending.slice(-65536) }
        }, (code, reason) => { entries.delete(id); if (closed) return; if (reason) api.stderr.write(`\r\n${id}: ${reason}\r\n`); if (active === id && !muted) finish(code) }, cwd)
        return entry
    }
    const control = async (command: Network_Command) => {
        muted = true
        try {
            if (command.kind === "switch" && !command.id) {
                api.stdout.write("\r\n" + (network?.list() ?? [{ id: main.node, roles: [], online: main.online }]).map(node => `${node.id} ${node.online ? "online" : "offline"} ${node.roles.join(", ")}`).join("\r\n") + "\r\n")
                return
            }
            const id = command.id === "-" ? previous : command.id!
            if (command.kind === "once") {
                const link = network ? await network.connect(id) : id === main.node ? main : null
                if (!link || closed) throw new Error(`Server ${id} is offline`)
                api.stdout.write(`\r\n[${id}]\r\n`)
                await new Promise<void>(done => { foreground = open_pty_session(link, size[0], size[1], text => api.stdout.write(text), (code, reason) => { foreground = null; if (reason || code) api.stderr.write(`\r\n${reason || `Command exited ${code}`}\r\n`); done() }, undefined, command.command) })
                return
            }
            const existing = entries.has(id), entry = await attach(id, command.cwd)
            previous = active; active = id; entry.session?.resize(size[0], size[1]); flush(entry)
            if (existing) {
                const windows = network?.list().find(node => node.id === id)?.platform?.startsWith("win32")
                entry.session?.write(command.cwd ? windows ? `Set-Location -LiteralPath '${command.cwd.replaceAll("'", "''")}'\r` : `cd -- '${command.cwd.replaceAll("'", "'\\''")}'\r` : "\r")
            }
        } catch (error) { api.stderr.write(`\r\n${error instanceof Error ? error.message : "Cannot select server"}\r\n`) }
        finally { muted = false; const entry = entries.get(active); if (entry) flush(entry); else if (!closed) finish(1) }
    }
    api.resize = (cols, rows) => { size = [cols, rows]; entries.get(active)?.session?.resize(cols, rows); foreground?.resize(cols, rows) }
    api.on_interrupt(() => (foreground ?? entries.get(active)?.session)?.write("\x03"))
    api.signal.addEventListener("abort", () => finish(129), { once: true })
    void (async () => {
        await attach(active)
        while (!api.signal.aborted && !closed) {
            const chunk = await api.stdin.read()
            if (chunk === null) { if (api.stdin.ended) { finish(0); break }; continue }
            const entry = entries.get(active)
            if (!entry) break
            for (const part of entry.control.input(chunk)) {
                if ("bytes" in part) entries.get(active)?.session?.write(part.bytes)
                else await control(part.control)
            }
        }
    })().catch(error => { api.stderr.write(`${error instanceof Error ? error.message : "Terminal failed"}\r\n`); finish(1) })
    return result
}

export const server_programs: Record<string, program> = { server_sh }
