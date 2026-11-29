/* Run npm through its Node entry on every platform without a shell. */
import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"

export async function run_npm(args: string[], cwd = process.cwd()): Promise<void> {
    const candidates = [process.env.npm_execpath, join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js"), join(dirname(process.execPath), "../lib/node_modules/npm/bin/npm-cli.js")]
    const npm_cli = candidates.find(file => file && existsSync(file))
    if (!npm_cli && process.platform === "win32") throw new Error("Cannot locate npm CLI; install npm alongside Node")
    await new Promise<void>((resolve, reject) => {
        const child = spawn(npm_cli ? process.execPath : "npm", npm_cli ? [npm_cli, ...args] : args, { cwd, stdio: "inherit", windowsHide: true })
        child.once("error", reject)
        child.once("exit", code => code === 0 ? resolve() : reject(new Error(`npm exited ${code}`)))
    })
}
