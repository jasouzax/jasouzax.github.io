/* Produce a load-unpacked extension, retaining its fixed ID and native host sources. */
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

export function ext_command(root: string): string {
    const installed = fileURLToPath(new URL("../../../", import.meta.url))
    const source = join(installed, "extension"), out = join(root, ".cache", "extension")
    const manifest = JSON.parse(readFileSync(join(source, "manifest.json"), "utf8"))
    if (manifest.manifest_version !== 3 || !manifest.key) throw new Error("Extension requires a keyed Manifest V3 manifest")
    mkdirSync(out, { recursive: true })
    for (const name of ["manifest.json", "background.js", "content.js", "allowed_origins.json", "host", "xinitrc.example", "README.md"]) cpSync(join(source, name), join(out, name), { recursive: true })
    cpSync(join(installed, "shared", "host"), join(out, "host", "shared"), { recursive: true })
    writeFileSync(join(out, "host", "host.ts"), 'import "./shared/main.ts"\n')
    for (const name of ["frame", "protocol", "pty"]) writeFileSync(join(out, "host", `${name}.ts`), `export * from "./shared/${name}.ts"\n`)
    console.log(`Extension ready for Load unpacked: ${out}. Native host installation: node ${join(out, "host", "install.ts")}`)
    return out
}
