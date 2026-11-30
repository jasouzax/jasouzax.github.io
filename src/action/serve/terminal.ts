/* Packaged apps ship ConPTY; source checkouts compile it into generated serve state when needed. */
import { existsSync, mkdirSync, statSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export async function terminal_helper(root: string): Promise<string | undefined> {
    if (process.platform !== "win32") return undefined
    const source = fileURLToPath(new URL("../../../", import.meta.url)), installed = join(source, "shared/host/pty_win.exe")
    if (existsSync(installed)) return installed
    const directory = join(root, ".cache/serve"), helper = join(directory, "pty_win.exe")
    mkdirSync(directory, { recursive: true })
    if (!existsSync(helper) || statSync(helper).mtimeMs < statSync(join(source, "shared/host/pty_win.c")).mtimeMs) (await import("../build/native.ts")).compile_windows_pty(source, helper)
    return helper
}
