import { plugin_matches, select_case, select_flow_case, plugin_serves_flow, type plugin_info, type plugin_case } from "../../shared/content/plugin.ts"
import { flow_kind_of } from "./flow.ts"
import { load_script } from "./script.ts"
import { load_plugin_wasm } from "./wasm.ts"
import type { Conversion_Context } from "../conversion/plugins.ts"
import { available_converters } from "../conversion/index.ts"
import { comparison_route, type Comparison_Route } from "./compare/graph.ts"
import { comparison_body, type Comparison_Context } from "./compare/body.ts"
import type { desk_window, state as desk_state } from "../index.ts"
import type { register_map_resources } from "../menu/map.ts"

export type plugin_host = {
    html: (item: desk_window, signal: AbortSignal) => HTMLElement
    image_pdf: (item: desk_window, signal: AbortSignal) => HTMLElement
    mirror: (item: desk_window, signal: AbortSignal) => HTMLElement
    editor: (item: desk_window, hex_mode?: boolean) => HTMLElement
    media: (item: desk_window) => HTMLElement
    terminal: (item: desk_window) => HTMLElement | null
    fallback: (item: desk_window) => HTMLElement
    markdown: (item: desk_window, signal: AbortSignal) => HTMLElement
    notebook: (item: desk_window, signal: AbortSignal) => HTMLElement
    folder: (item: desk_window, signal: AbortSignal) => HTMLElement
    messages: (item: desk_window, signal: AbortSignal) => HTMLElement
    auto_script: (item: desk_window, signal: AbortSignal) => HTMLElement
    auto_site: (item: desk_window, signal: AbortSignal) => HTMLElement
    state: typeof desk_state
    text: (key: string) => string
    render_window: (item: desk_window) => void
    save_window: (item: desk_window) => Promise<void>
    register_map_resources: typeof register_map_resources
}

export type plugin_context = {
    item: desk_window
    plugin: plugin_info
    host: plugin_host
    signal: AbortSignal
    load_wasm: () => Promise<WebAssembly.Module>
    case?: plugin_case
}
export type plugin_module = {
    convert?: (context: Conversion_Context) => Promise<Blob>
    compare?: (context: Comparison_Context) => Promise<HTMLElement>
    matches?: (context: plugin_context) => boolean
    render?: (context: plugin_context) => HTMLElement | null
    setup?: (context: plugin_context) => void | (() => void)
}

let registry: Promise<plugin_info[]> | null = null

export function plugin_registry(): Promise<plugin_info[]> {
    return registry ??= fetch("/assets/plugins.json", { cache: "no-cache" }).then(async response => {
        if (!response.ok) throw new Error(`Plugins: ${response.status}`)
        return response.json()
    }).catch(error => { registry = null; throw error })
}

// XML order resolves ties; Default is always the last fallback. Scripts can refine a
// trigger, install desk contributions, and release them when the body is replaced.
export async function prepare_plugins(item: desk_window, host: plugin_context["host"], signal: AbortSignal, ordinary = false): Promise<{ context: plugin_context, module: plugin_module }[]> {
    const plugins = await plugin_registry()
    const kind = ordinary ? "" : flow_kind_of(item)
    const candidates = plugins.filter(plugin => plugin_matches(plugin, item))
        .sort((a, b) => Number(a.id === "default") - Number(b.id === "default"))
    const result = []
    let comparison_edges: Promise<[import("../conversion/graph.ts").Converter[], import("../conversion/graph.ts").Converter[]]> | undefined
    for (const plugin of candidates) {
        if (signal.aborted) break
        try {
            let flow_entry = kind && item.parent && plugin_serves_flow(plugin, kind)
                ? select_flow_case(plugin.cases ?? [], kind, item.parent, item) : null
            let comparison: Comparison_Route | null = null
            const compares = (entry: plugin_case) => (entry.script ? entry.script_exports : plugin.script_exports)?.includes("compare") ?? false
            if (kind === "compare" && item.parent?.file && item.file && plugin_serves_flow(plugin, kind)
                && (!flow_entry || compares(flow_entry)) && plugin.cases?.some(compares)) {
                const [left, right] = await (comparison_edges ??= Promise.all([available_converters(item.parent), available_converters(item)]))
                if (signal.aborted) break
                comparison = comparison_route(plugin.cases, item.parent, item, left, right, compares)
                if (comparison) flow_entry = comparison.entry
            }
            // Own resources still have ordinary viewers when no comparator applies.
            const entry = flow_entry ?? ((!kind || kind === "compare") ? (plugin.cases?.length ? select_case(plugin.cases, item) : undefined) : null)
            if (entry === null) continue
            const script = entry?.script ?? plugin.script
            const exports = entry?.script ? entry.script_exports : plugin.script_exports
            const converter_only = plugin.from && plugin.to && exports?.includes("convert") && !exports.some(name => ["matches", "render", "setup"].includes(name))
            const body_script = script && !converter_only
            const module: plugin_module = body_script ? { ...await load_script(script!, entry?.script ? entry.script_sha256 : plugin.script_sha256) } : {}
            const context = { item, host, signal, plugin, case: entry, load_wasm: () => load_plugin_wasm(plugin) }
            if (comparison) {
                if (!module.compare) throw new Error(`Plugin ${plugin.id} has no compare(context) export`)
                const plan = comparison, compare = module.compare
                module.render = context => comparison_body(context, plan, compare)
            }
            // A script can override the host renderer or only add custom actions.
            if (!module.render && entry?.host) module.render = context => render_host(entry.host!, context)
            if (!module.render && !module.setup) continue
            if (!signal.aborted && (!module.matches || module.matches(context))) result.push({ context, module })
        } catch (error) {
            console.warn(`Plugin ${plugin.id} failed to load`, error)
        }
    }
    return result
}

function render_host(name: NonNullable<plugin_case["host"]>, { item, host, signal }: plugin_context): HTMLElement | null {
    switch (name) {
        case "html": return host.html(item, signal)
        case "image_pdf": return host.image_pdf(item, signal)
        case "mirror": return host.mirror(item, signal)
        case "text": return host.editor(item)
        case "media": return host.media(item)
        case "shell": return host.terminal(item)
        case "markdown": return host.markdown(item, signal)
        case "notebook": return host.notebook(item, signal)
        case "folder": return host.folder(item, signal)
        case "messages": return host.messages(item, signal)
        case "auto_script": return host.auto_script(item, signal)
        case "auto_site": return host.auto_site(item, signal)
        case "default": return host.fallback(item)
    }
}
