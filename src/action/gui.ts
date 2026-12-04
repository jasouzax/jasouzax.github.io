/* Start Electron on the same executable entry, with a scoped environment and the ready local serve endpoint. */
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import { once } from "node:events"
import { fileURLToPath } from "node:url"
import { dirname } from "node:path"
import { build_gui } from "../gui/build.ts"
import { static_serve_command } from "./serve/static.ts"
import type { flags } from "../cli/config.ts"
import { electron_command } from "../cli/electron.ts"
import { host_login_required } from "../../shared/host/login.ts"
import { serve_command } from "./serve.ts"

export async function gui_command(root: string, flags: flags, args: string[], ready: () => void = () => {}): Promise<void> {
    console.log("Preparing local desktop runtime")
    const directory = await build_gui(root)
    const secure_server = !flags.serve_url && host_login_required(true, process.geteuid?.()) ? await serve_command(root, { ...flags, static: false, host: "127.0.0.1", port: "0" }, { native: true }) : undefined
    const server = flags.serve_url || secure_server ? undefined : await static_serve_command(root, { ...flags, host: "127.0.0.1", port: "0" })
    if (server && !server.listening) await once(server, "listening")
    const origin = flags.serve_url ? String(flags.serve_url) : secure_server?.url.origin ?? `http://127.0.0.1:${(server!.address() as { port: number }).port}`
    const env: NodeJS.ProcessEnv = { ...process.env, JAZU_GUI_PROCESS: "1", JAZU_GUI_RUNTIME: directory, JAZU_APP_URL: `${origin}/desk` }
    if(process.versions.electron)env.JAZU_HOST_PATH=dirname(dirname(process.execPath))
    delete env.JAZU_TLS_FINGERPRINT
    if (flags.tls_fingerprint) env.JAZU_TLS_FINGERPRINT = String(flags.tls_fingerprint)
    else if (secure_server?.fingerprint) env.JAZU_TLS_FINGERPRINT = secure_server.fingerprint
    delete env.ELECTRON_RUN_AS_NODE; delete env.JAZU_PROCESS_WORKER
    const executable = process.versions.electron ? process.execPath : createRequire(import.meta.url)("electron") as string
    const command = electron_command(executable, [fileURLToPath(new URL("../main.ts", import.meta.url)), ...args], env)
    const child = spawn(command.executable, command.args, { cwd: root, env, stdio: ["ignore", "inherit", "inherit", "ipc"], windowsHide: false })
    let readiness_error: Error | undefined
    child.on("message", (message: any) => {
        if(message?.type!=="ready")return
        if(message.visible!==true){readiness_error=new Error("The desktop window did not become visible");child.kill();return}
        ready()
    })
    try {
        const [code] = await once(child, "exit")
        if(readiness_error)throw readiness_error
        if (code !== 0) throw new Error(`Desktop exited ${code}`)
    } finally { server?.close(); server?.closeIdleConnections(); await secure_server?.close() }
}
