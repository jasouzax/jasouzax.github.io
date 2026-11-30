/* The emulated server's automation browser has its own profile and dies with its owning serve process. */
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath } from "node:url"
import { join, parse } from "node:path"
import { electron_command } from "../../cli/electron.ts"
import { stop_tree } from "../../cli/schedule/process.ts"
import { terminal_helper } from "./terminal.ts"

export async function local_browser(root: string, origin: URL, secret: string): Promise<{ close(): Promise<void> }> {
    const executable = process.versions.electron ? process.execPath : createRequire(import.meta.url)("electron") as string
    const env: NodeJS.ProcessEnv = { ...process.env, JAZU_NODE_PROCESS: "1", JAZU_NODE_ROOT: root, JAZU_BROWSER_STATE: join(root, ".server/serve/browser"), SERVER_ROOT: parse(root).root, JAZU_ORIGIN: origin.origin, SERVER_AGENT_SECRET: secret, ...(process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY ? { JAZU_VIRTUAL_DISPLAY: "1" } : {}) }
    delete env.ELECTRON_RUN_AS_NODE; delete env.JAZU_PROCESS_WORKER; delete env.JAZU_GUI_PROCESS
    env.JAZU_PTY_HELPER = await terminal_helper(root)
    const command = electron_command(executable, [fileURLToPath(new URL("../../main.ts", import.meta.url))], env)
    const child = spawn(command.executable, command.args, { cwd: root, env, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "inherit", "inherit", "ipc"] })
    let exited = false
    const done = new Promise<void>(resolve => { child.once("exit", () => { exited = true; resolve() }); child.once("error", () => { exited = true; resolve() }) })
    const close = async () => {
        if (exited) return
        child.send({ type: "shutdown" }, () => {})
        const timer = setTimeout(() => { if (!exited && child.pid) void stop_tree(child.pid) }, 5000)
        try { await done } finally { clearTimeout(timer) }
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
        await new Promise<void>((resolve, reject) => {
            child.once("error", () => reject(new Error("Cannot start the local automation browser")))
            child.once("exit", () => reject(new Error("Local automation browser exited before readiness")))
            child.on("message", (message: any) => { if (message?.type === "ready") resolve() })
            timer = setTimeout(() => reject(new Error("Local automation browser did not become ready")), 30000)
        })
        return { close }
    } catch (error) { await close(); throw error }
    finally { clearTimeout(timer) }
}
