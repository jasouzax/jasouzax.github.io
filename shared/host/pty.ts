/*
 * Real pseudo-terminal sessions for the host.
 * Entities:
 *   open_pty      - starts one interactive shell on a pty and reports its output and exit
 *   Pty_Session   - what the host may do with it: write, resize, pause/resume output, close
 *   pick_backend  - "python" (resize works) or "script" (util-linux fallback, fixed size)
 * Scope:
 *   Spawns the user's shell with explicit argument boundaries; interactive and owner-requested one-off sessions share this transport.
 *   Output is delivered as raw bytes; framing and base64 belong to host.ts.
 */
import { spawn } from "node:child_process"
import type { ChildProcess } from "node:child_process"
import { accessSync, constants } from "node:fs"
import { delimiter, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

export type Pty_Backend = "python" | "script" | "conpty"

export type Pty_Options = { cols: number, rows: number, cwd: string, shell: string, shell_args?: string[], env: NodeJS.ProcessEnv, backend: Pty_Backend, helper?: string, shim?: string }

export type Pty_Events = { on_data: (chunk: Buffer) => void, on_exit: (code: number) => void }

export type Pty_Session = {
    write: (data: Buffer) => void
    resize: (cols: number, rows: number) => void
    pause: () => void
    resume: () => void
    close: () => void
}

const shim = join(typeof __dirname === "string" ? __dirname : dirname(fileURLToPath(import.meta.url)), "pty_shim.py")

function on_path(program: string): boolean {
    return (process.env.PATH ?? "").split(delimiter).some(directory => {
        try { accessSync(join(directory, program), constants.X_OK); return true } catch { return false }
    })
}

export function pick_backend(): Pty_Backend {
    if (process.platform === "win32") return "conpty"
    const forced = process.env.JAZU_HOST_PTY
    if (forced === "python" || forced === "script") return forced
    if (on_path("python3")) return "python"
    if (on_path("script")) return "script"
    throw new Error("no pty backend: install python3 (preferred) or util-linux's script")
}

function quote(word: string): string {
    return `'${word.replaceAll("'", "'\\''")}'`
}

function launch(options: Pty_Options): ChildProcess {
    if (options.backend === "conpty") return spawn(options.helper ?? join(dirname(shim), "pty_win.exe"), [String(options.cols), String(options.rows), options.shell, ...(options.shell_args ?? [])], {cwd:options.cwd,env:options.env,stdio:["pipe","pipe","pipe"],windowsHide:true})
    const spawn_options = { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe", "pipe"] }
    if (options.backend === "python") return spawn("python3", [options.shim ?? shim, String(options.cols), String(options.rows), options.shell, ...(options.shell_args ?? ["-i"])], spawn_options)
    // script cannot be resized later; the size is applied once, before the shell takes over
    const command = `stty cols ${options.cols} rows ${options.rows} 2>/dev/null; exec ${[options.shell, ...(options.shell_args ?? ["-i"])].map(quote).join(" ")}`
    return spawn("script", ["-qefc", command, "/dev/null"], spawn_options)
}

export function open_pty(options: Pty_Options, events: Pty_Events): Pty_Session {
    const child = launch(options)
    let ended = false
    const finish = (code: number): void => {
        if (ended) return
        ended = true
        events.on_exit(code)
    }
    child.stdout!.on("data", (chunk: Buffer) => events.on_data(chunk))
    child.stderr!.on("data", (chunk: Buffer) => process.stderr.write(`[pty] ${chunk}`))
    child.stdin!.on("error", () => undefined)
    child.stdio[3]?.on("error", () => undefined)
    child.on("error", error => { process.stderr.write(`[pty] ${error.message}\n`); finish(127) })
    // "close" (not "exit") so every byte the shell printed has been read first
    child.on("close", (code, signal) => finish(code ?? (signal ? 129 : 1)))
    const packet = (type: string, data: Buffer): void => {
        const header=Buffer.alloc(5);header[0]=type.charCodeAt(0);header.writeUInt32LE(data.length,1)
        child.stdin!.write(Buffer.concat([header,data]))
    }
    return {
        write: data => { if (!ended) {if(options.backend==="conpty"){for(let offset=0;offset<data.length;offset+=65536)packet("I",data.subarray(offset,offset+65536))}else child.stdin!.write(data)} },
        resize: (cols, rows) => { if(ended)return;if(options.backend==="conpty"){const data=Buffer.alloc(4);data.writeUInt16LE(cols,0);data.writeUInt16LE(rows,2);packet("R",data)}else if (options.backend === "python") (child.stdio[3] as NodeJS.WritableStream).write(`R ${rows} ${cols}\n`) },
        pause: () => child.stdout!.pause(),
        resume: () => child.stdout!.resume(),
        close: () => {
            if(ended)return
            if(options.backend!=="conpty"){child.kill("SIGHUP");return}
            packet("C",Buffer.alloc(0));child.stdin!.end()
            const timer=setTimeout(()=>{if(!ended)child.kill("SIGTERM")},2000);timer.unref();child.once("close",()=>clearTimeout(timer))
        },
    }
}
