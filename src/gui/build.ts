/* Sandboxed preloads and the native host are compiled from the one installed codebase, into the site's cache. */
import { build } from "esbuild"
import { copyFileSync, mkdirSync, existsSync, statSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export async function build_gui(root: string): Promise<string> {
    const directory = join(root, ".cache/gui"), source = fileURLToPath(new URL("../../", import.meta.url))
    mkdirSync(directory, { recursive: true })
    for (const [entry, name] of [["src/gui/host/preload.ts", "preload"], ["src/gui/browser/preload.ts", "browser"], ["shared/host/main.ts", "host"]]) await build({ entryPoints: [join(source, entry)], outfile: join(directory, `${name}.cjs`), bundle: true, platform: "node", format: "cjs", target: "node22", external: ["electron"], logLevel: "error" })
    copyFileSync(join(source, "shared/host/pty_shim.py"), join(directory, "pty_shim.py"))
    if(process.platform==="win32") {
        const helper=join(source,"shared/host/pty_win.exe"),destination=join(directory,"pty_win.exe")
        if(existsSync(helper))copyFileSync(helper,destination)
        else if(!existsSync(destination)||statSync(destination).mtimeMs<statSync(join(source,"shared/host/pty_win.c")).mtimeMs)(await import("../action/build/native.ts")).compile_windows_pty(source,destination)
    }
    return directory
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) console.log(await build_gui(process.cwd()))
