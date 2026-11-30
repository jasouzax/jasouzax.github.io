/* Stream an allowlisted content archive directly into an isolated application volume. */
import { readdirSync, lstatSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { pipeline } from "node:stream/promises"
import { command_failure } from "./command.ts"

export function content_entries(root: string, allowed: (path: string) => boolean): string[] {
    const entries: string[] = []
    const visit = (name: string) => {
        const file = join(root, name)
        if (!allowed(file)) return
        if (lstatSync(file).isSymbolicLink()) throw new Error("Content symlinks are not allowed in node transfers")
        entries.push(name)
        if (lstatSync(file).isDirectory()) for (const child of readdirSync(file)) visit(`${name}/${child}`)
    }
    visit("content")
    return entries
}

export async function transfer_content(root: string, context: string, container: string, allowed: (path: string) => boolean, destination = { file: "docker", args: ["cp", "-", `${container}:/site/code`] }): Promise<void> {
    const list = join(context, "content.files")
    writeFileSync(list, content_entries(root, allowed).join("\0") + "\0")
    const archive = spawn("tar", ["-cf", "-", "--null", "--verbatim-files-from", "--no-recursion", "-T", list], { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
    const target = spawn(destination.file, destination.args, { cwd: root, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] })
    let tail = "", killed = false
    for (const process of [archive, target]) process.stderr.on("data", bytes => { tail = (tail + bytes.toString()).slice(-32768) })
    const timer = setTimeout(() => { killed = true; archive.kill(); target.kill() }, 20 * 60_000)
    try {
        const [source, sink] = await Promise.all([once(archive, "close"), once(target, "close"), pipeline(archive.stdout, target.stdin)])
        if (source[0] !== 0 || sink[0] !== 0) throw Error("Transfer failed")
    } catch { archive.kill(); target.kill(); throw command_failure("content transfer", { stderr: tail, killed }) }
    finally { clearTimeout(timer) }
}
