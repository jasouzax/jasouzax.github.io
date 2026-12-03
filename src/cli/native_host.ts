/* Native messaging bypasses the action scheduler: stdout is exclusively framed protocol. */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { extension_id, install_host } from "../../extension/host/install.ts"
import { ext_command } from "../action/build/extension.ts"

export async function native_host_command(args: string[], root = process.cwd()): Promise<void> {
    if (args[0] === "install") {
        const extension = join(root, ".cache/extension")
        if (!existsSync(join(extension, "manifest.json"))) {
            if (args.includes("--uninstall")) throw Error("Use the installed extension's host/install.ts to uninstall a legacy installation")
            ext_command(root)
        }
        install_host(args.slice(1), { extension_dir: extension, command: [process.execPath, fileURLToPath(new URL("../main.ts", import.meta.url)), "native-host"] })
        return
    }
    const manifest = JSON.parse(readFileSync(new URL("../../extension/manifest.json", import.meta.url), "utf8"))
    const origin = `chrome-extension://${extension_id(manifest.key)}/`
    if (args.length && (args[0] !== origin || args.length > 2 || args.length === 2 && !/^--parent-window=\d+$/.test(args[1]))) throw Error("Native messaging accepts only its pinned extension origin")
    await import("../../shared/host/main.ts")
}
