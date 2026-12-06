import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { build } from "esbuild"
import type { site_model } from "../load/model.ts"
import type { output_files } from "../style/theme.ts"
import type { plugin_info, plugin_case } from "../../shared/content/plugin.ts"
import { plugin_conversion_edges, plugin_conversion_fields } from "../../shared/content/plugin.ts"
import { inside } from "../../shared/paths.ts"
import { report_error } from "../../shared/diag.ts"
import { where_of } from "../../shared/content/xml.ts"
import { sha256 } from "../../shared/util.ts"

export async function compile_plugins(model: site_model, files: output_files): Promise<plugin_info[]> {
    const manifest: plugin_info[] = []
    const seen = new Set<string>()
    for (const node of model.plugins) {
        if (seen.has(node.attrs.id)) {
            report_error(model.diag, where_of(node), `duplicate plugin ${node.attrs.id}`)
            continue
        }
        seen.add(node.attrs.id)
        const info: plugin_info = { ...node.attrs, id: node.attrs.id, version: node.attrs.version }
        if (node.children.length) info.cases = node.children.filter(child => child.tag === "case").map(child => ({ ...child.attrs }) as plugin_case)
        const publish = async (kind: "script" | "wasm", reference: string, owner?: plugin_info | plugin_case): Promise<string> => {
            const source = resolve(reference.startsWith("/") ? model.content_dir : dirname(node.file), reference.replace(/^\//, ""))
            if (!inside(model.content_dir, source) || !existsSync(source) || !statSync(source).isFile() || !inside(realpathSync(model.content_dir), realpathSync(source))) {
                report_error(model.diag, where_of(node), `plugin ${kind} must be a file inside content: ${reference}`)
                return reference
            }
            let bytes: Uint8Array = readFileSync(source)
            if (kind === "script") {
                const result = await build({ entryPoints: [source], bundle: true, write: false, format: "esm", platform: "browser", target: "es2020", minify: model.mode === "production", logLevel: "silent", metafile: true })
                bytes = result.outputFiles[0].contents
                if (owner) owner.script_exports = Object.values(result.metafile.outputs)[0].exports
            } else if (sha256(bytes) !== info.sha256?.toLowerCase()) {
                report_error(model.diag, where_of(node), `plugin WASM integrity mismatch: ${reference}`)
            }
            const digest = sha256(bytes)
            if (kind === "script" && owner) owner.script_sha256 = digest
            const name = `assets/plugins/${kind === "script" ? digest : digest.slice(0, 16)}.${kind === "script" ? "js" : "wasm"}`
            files.set(name, Buffer.from(bytes))
            return "/" + name
        }
        if (info.script) info.script = await publish("script", info.script, info)
        if (info.wasm) info.wasm = await publish("wasm", info.wasm)
        for (const entry of info.cases ?? []) if (entry.script) entry.script = await publish("script", entry.script, entry)
        try { if (plugin_conversion_edges(info).length) plugin_conversion_fields(info) }
        catch (error) { report_error(model.diag, where_of(node), `plugin conversion: ${(error as Error).message}`) }
        manifest.push(info)
    }
    files.set("assets/plugins.json", JSON.stringify(manifest))
    return manifest
}
