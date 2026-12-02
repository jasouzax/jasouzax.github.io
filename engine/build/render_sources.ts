/* Only renderer imports and its dependency lock affect document compilation; browser bundles carry their own hashes. */
import { build } from "esbuild"
import { join, resolve } from "node:path"
import { existsSync } from "node:fs"
import { sha256 } from "../../shared/util.ts"
import type { site_model } from "../load/model.ts"
import { source_root } from "./source.ts"
import { Source_Manifest } from "../load/manifest.ts"

export async function render_source_hash(model: site_model): Promise<string> {
    const sources = model.sources ?? new Source_Manifest(model.root)
    try {
        const result = await build({ absWorkingDir: source_root, entryPoints: [join(source_root, "engine/tags/page.tsx")], bundle: true, write: false, metafile: true, packages: "external", platform: "node", format: "esm", logLevel: "silent" })
        const files = Object.keys(result.metafile.inputs).map(file => resolve(source_root, file)).sort()
        const lock = join(source_root, "package-lock.json")
        if (existsSync(lock)) files.push(lock)
        return sha256(files.map(file => `${file}\0${sources.hash(file)}`).join("\n"))
    } catch {
        // Future import forms must remain correct even when the optional dependency analysis cannot understand them.
        const lock = join(source_root, "package-lock.json")
        const trees = ["engine", "shared"].map(name => sources.tree(join(source_root, name)))
        return sha256([...trees, existsSync(lock) ? sources.hash(lock) : ""].join("\n"))
    }
}
