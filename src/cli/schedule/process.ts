/* Each graph node owns a process tree, an explicit IPC readiness signal and prefixed output. */
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { StringDecoder } from "node:string_decoder"
import { mkdirSync, openSync, closeSync } from "node:fs"
import { join } from "node:path"
import { action_environment, refresh_private_config, type Loaded_Config } from "../config.ts"
import type { Invocation } from "../parse.ts"
import type { Process_Node, Running_Process, Ready_Info, Launcher } from "../schedule.ts"
import { node_launch } from "../../action/node/request.ts"

export function prefixed_output(label: string, write: (value: string) => void): { data: (bytes: Buffer) => void, end: () => void } {
    const decoder = new StringDecoder("utf8")
    let pending = ""
    const flush = () => { const lines = pending.split(/\r?\n/); pending = lines.pop()!; for (const line of lines) write(`${label ? `[${label}] ` : ""}${line}\n`) }
    return { data(bytes) { pending += decoder.write(bytes); flush() }, end() { pending += decoder.end(); flush(); if (pending) write(`${label ? `[${label}] ` : ""}${pending}\n`); pending = "" } }
}
export async function stop_tree(pid: number): Promise<void> {
    if (process.platform !== "win32") { try { process.kill(-pid, "SIGTERM") } catch {} return }
    await new Promise<void>(resolve => { const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); killer.once("error", () => resolve()); killer.once("exit", () => resolve()) })
}
export function process_launcher(invocation: Invocation, loaded: Loaded_Config): Launcher {
    const inherited = { ...process.env }
    const new_connections = new Map<string, string>()
    return (node: Process_Node, ready: Map<number, Ready_Info>): Running_Process => {
        const launch = node_launch(node, invocation)
        const environment = action_environment(node.request.action, refresh_private_config(node.request.action, loaded), invocation.env, inherited)
        if (node.request.action === "node" && node.target) {
            if (launch.connection) { environment.JAZU_NODE_CONNECT_TARGET = launch.connection; new_connections.set(node.target, launch.connection) }
            const connection = new_connections.get(node.target)
            if (connection) environment[`SERVER_SSH_${node.target.toUpperCase().replace(/-/g, "_")}`] = connection
        }
        const source_entry = fileURLToPath(new URL("../../main.ts", import.meta.url))
        const compiled = Boolean(process.versions.electron)
        if (compiled) environment.ELECTRON_RUN_AS_NODE = "1"
        environment.JAZU_PROCESS_WORKER = "1"
        let log: number | undefined
        if (invocation.options.detach && node.kind === "service") {
            const directory = join(loaded.root, ".cache/processes"); mkdirSync(directory, { recursive: true })
            log = openSync(join(directory, `${node.label.replace(/[^a-zA-Z0-9_.-]/g, "_")}.log`), "a")
        }
        const child = spawn(process.execPath, [source_entry, "--worker"], { cwd: loaded.root, env: environment, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", log ?? "pipe", log ?? "pipe", "ipc"] })
        if (log !== undefined) closeSync(log)
        const label = invocation.actions.length > 1 ? node.label : ""
        const output = prefixed_output(label, value => process.stdout.write(value)), error = prefixed_output(label, value => process.stderr.write(value))
        child.stdout?.on("data", output.data); child.stderr?.on("data", error.data)
        child.stdout?.on("end", output.end); child.stderr?.on("end", error.end)
        let became_ready = false, mark_ready!: (info: Ready_Info) => void
        const ready_promise = new Promise<Ready_Info>(resolve => { mark_ready = resolve })
        child.on("message", (message: any) => { if (message?.type === "ready" && !became_ready) { became_ready = true; mark_ready({ url: typeof message.url === "string" ? message.url : undefined, fingerprint: typeof message.fingerprint === "string" ? message.fingerprint : undefined }) } })
        const done = new Promise<number>(resolve => { child.once("error", error => { process.stderr.write(`[${node.label}] ${error.message}\n`); resolve(1) }); child.once("exit", async code => {
            // Service children can survive a worker crash and keep its output pipes open.
            if (node.kind === "service" && child.pid) await stop_tree(child.pid).catch(() => {})
            resolve(code ?? 1)
        }) })
        const serve = node.needs.map(edge => ready.get(edge.id)).find(info => info?.url)
        child.send({ ...launch.payload, loaded: { ...loaded, private_values: {} }, serve_url: serve?.url, fingerprint: serve?.fingerprint }, error => { if (error) void stop_tree(child.pid!) })
        return { ready: ready_promise, done, stop: () => child.pid ? stop_tree(child.pid) : Promise.resolve(), detach() { if (child.connected) child.disconnect(); child.unref() } }
    }
}
