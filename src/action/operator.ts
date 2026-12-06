/* Maintenance helpers are reached through registered actions; subprocess arguments never use a shell. */
import { spawn } from "node:child_process"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"
import { resolve } from "node:path"
import { parse_args } from "./operator/args.ts"
import type { Action_Request } from "../cli/parse.ts"
import type { flags } from "../cli/config.ts"

export const source_root = fileURLToPath(new URL("../../", import.meta.url))
export async function run_program(command: string, args: string[], cwd: string): Promise<void> {
    await new Promise<void>((done, reject) => {
        const child = spawn(command, args, { cwd, stdio: "inherit", windowsHide: true })
        child.once("error", reject)
        child.once("exit", (code, signal) => code === 0 ? done() : reject(new Error(`Command failed (${signal ?? code}): ${command}`)))
    })
}
export const run_node = (args: string[], root: string) => run_program(process.execPath, ["--import", pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href, ...args], root)
export const run_helper = (file: string, args: string[], root: string) => run_node([resolve(source_root, file), ...args], root)
export function operator_arguments(request: Action_Request, flags: flags): { words: string[], flags: flags, root: string } {
    const parsed = parse_args([...(request.operands ?? []), ...(request.args ?? [])])
    const combined = { ...flags, ...parsed.flags }
    return { words: parsed.words, flags: combined, root: resolve(String(combined.root ?? process.cwd())) }
}
