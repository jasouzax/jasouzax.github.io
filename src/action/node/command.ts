/* Long image builds must not fail because progress output exceeded an in-memory capture buffer. */
import { spawn } from "node:child_process"

export function command_failure(file: string, error: { code?: unknown, stderr?: unknown, killed?: boolean }): Error {
    const kind = /no space left on device|ENOSPC/i.test(String(error.stderr ?? "")) || error.code === "ENOSPC" ? "storage exhausted" : error.code === "ENOENT" ? "executable unavailable" : error.killed ? "time budget exceeded" : error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" ? "tool output exceeded capture limit" : "command failed"
    return new Error(`${file} failed (${kind})`)
}

export function stream_command(file: string, args: string[], cwd: string, environment: NodeJS.ProcessEnv, timeout: number): Promise<string> {
    return new Promise((resolve, reject) => {
        const child = spawn(file, args, { cwd, env: environment, windowsHide: true, stdio: ["ignore", "ignore", "pipe"] })
        let tail = "", killed = false
        child.stderr.on("data", bytes => { tail = (tail + bytes.toString()).slice(-32768) })
        const timer = setTimeout(() => { killed = true; child.kill("SIGTERM") }, timeout)
        child.once("error", error => { clearTimeout(timer); reject(command_failure(file, error as NodeJS.ErrnoException)) })
        child.once("close", code => { clearTimeout(timer); code === 0 ? resolve("") : reject(command_failure(file, { stderr: tail, killed })) })
    })
}
