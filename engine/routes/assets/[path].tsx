/* Themes, fonts, runtime, WASM, plugins and page styles share one asset preparation stage. */
import { transform } from "esbuild"
import { bundle_runtime } from "../../build/bundle.ts"
import type { site_model } from "../../load/model.ts"
import { build_expertise, scss_data, type expertise_model } from "../../tags/expertise/model.ts"
import { compile_theme, compile_inline_layout, type output_files } from "../../style/theme.ts"
import { skeleton_css } from "../../style/skeleton.ts"
import { background_html, type page_assets, type theme_assets } from "../../tags/page.tsx"
import { nav_index } from "../../seo/head.tsx"
import { serialize, type serialized_node } from "../../../shared/vnode/vnode.tsx"
import { fail_on_errors, jazu_error } from "../../../shared/diag.ts"
import { emit_page_styles } from "../../style/page.tsx"
import { compile_plugins } from "../../tags/plugin.ts"

export async function prepare_assets(model: site_model, files: output_files, mode: "production" | "development") {
    const config = model.config, diag = model.diag
    await compile_plugins(model, files)
    const expertise_by_lang = new Map<string, expertise_model | null>(Object.keys(config.languages).map(lang => [lang, build_expertise(model, lang)]))
    fail_on_errors(diag)
    const data_scss = scss_data(expertise_by_lang.get(config.default_language) ?? null)
    const layout = compile_inline_layout(model, data_scss, files)
    const inline_css = (await transform(layout.css + skeleton_css, { loader: "css", minify: true })).code.trim()
    const built = model.themes.filter(node => node.attrs.name && (config.themes === "all" || config.themes.includes(node.attrs.name)))
    const themes: Record<string, theme_assets> = {}
    const manifest: Record<string, { css: string, js: string | null, label: string, colors: [string, string], background: serialized_node }> = {}
    for (const node of built) {
        const result = await compile_theme(model, node, data_scss, files, layout.sources)
        themes[result.name] = result
        manifest[result.name] = { css: result.css, js: result.js, label: result.label, colors: result.colors, background: serialize(background_html(model, result)) }
    }
    if (!themes[config.default_theme]) throw new jazu_error(`default theme "${config.default_theme}" is not built`, 2)
    files.set("assets/themes/manifest.json", JSON.stringify(manifest))
    const page_styles = emit_page_styles(model, files, data_scss)
    fail_on_errors(diag)
    const runtime = await bundle_runtime(files, mode)
    const nav = JSON.stringify(nav_index(model))
    files.set("assets/nav_index.json", nav)
    const assets: page_assets = { themes, inline_css, runtime_page: runtime.page, runtime_theme_switch: runtime.theme_switch, runtime_desk_shell: runtime.desk_shell, boot_script: runtime.boot, nav_index: nav, page_styles }
    return { assets, expertise_by_lang, manifest, inline_css, runtime, themes }
}
