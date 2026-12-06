/** Declared edges are discoverable without executing scripts; only a selected route loads code. */
import { plugin_conversion_edges, plugin_conversion_fields, type plugin_info } from "../../shared/content/plugin.ts"
import { mime_info_of } from "../../shared/mime.ts"
import { load_script } from "../plugin/script.ts"
import { load_plugin_wasm } from "../plugin/wasm.ts"
import type { Converter, Options } from "./graph.ts"
import type { plugin_module } from "../plugin/loader.ts"
export type Conversion_Context = { file: Blob, from: string, to: string, options: Options, signal: AbortSignal, plugin: plugin_info, load_wasm(): Promise<WebAssembly.Module> }
export function plugin_converters(plugins: readonly plugin_info[], load: (url: string, digest: string | undefined) => Promise<plugin_module> = load_script, wasm = load_plugin_wasm): Converter[] {
    return plugins.flatMap(plugin => {
        const edges = plugin_conversion_edges(plugin)
        if (!edges.length) return []
        const fields = plugin_conversion_fields(plugin), defaults = Object.fromEntries(fields.map(field => [field.key, field.value]))
        return edges.map(edge => ({
        id: `plugin:${plugin.id}:${edge.from}:${edge.to}`, ...edge,
        extension: mime_info_of(edge.to)?.extensions[0] ?? "bin", fields,
        async run(file: Blob, options: Options, signal: AbortSignal): Promise<Blob> {
            signal.throwIfAborted()
            const module = await load(plugin.script!, plugin.script_sha256)
            signal.throwIfAborted()
            if (!module.convert) throw new Error(`Plugin ${plugin.id} does not export convert(context)`)
            const result = await module.convert({ file, from: file.type, to: edge.to, options: { ...defaults, ...options }, signal, plugin, load_wasm: () => wasm(plugin) })
            signal.throwIfAborted()
            if (!(result instanceof Blob)) throw new Error(`Plugin ${plugin.id} conversion did not return a Blob`)
            return result
        },
        }))
    })
}
