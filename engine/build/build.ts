import { disk_hash, write_files } from "./write.ts"
import { writeFileSync, readFileSync, existsSync, statSync, unlinkSync } from "node:fs"
import { join } from "node:path"
import { load_config, type Config_Source } from "../../shared/config.ts"
import { new_diagnostics, fail_on_errors, type diagnostics } from "../../shared/diag.ts"
import { load_site, page_url, type site_model } from "../load/model.ts"
import type { output_files } from "../style/theme.ts"
import { brand_colors } from "../seo/cover.tsx"
import { load_cache, save_cache } from "./cache.ts"
import { page_hash, shared_hash } from "./graph.ts"
import { render_source_hash } from "./render_sources.ts"
import { theme_choices } from "../tags/page/head.tsx"
import type { Repository_Snapshots } from "../load/repository_snapshot.ts"
import { output_directory, output_file } from "../../shared/paths.ts"
import { synthesize, prepare_route_assets, page_route_names, render_page_routes, render_metadata_routes, render_resource_routes, render_pwa_routes } from "../routes/registry.ts"

export type build_options = {
    root: string
    out: string
    mode: "production" | "development"
    force: boolean
    build_date: Date
    only_check: boolean
    base_url?: string
    config_source?: Config_Source
    repository_snapshots?: (model: site_model) => Repository_Snapshots | Promise<Repository_Snapshots>
}

export type build_result = {
    model: site_model
    diag: diagnostics
    written: string[]
    skipped: number
    pages: number
    report_files?: ReadonlyMap<string, string | Uint8Array>
}

export async function build_site(options: build_options): Promise<build_result> {
    options.out = output_directory(options.root, options.out)
    if (!Number.isFinite(options.build_date.getTime())) throw new Error("Invalid build date")
    const config = await load_config(options.root, options.config_source)
    if (options.base_url) {
        const url = new URL(options.base_url)
        if (!["https:", "http:"].includes(url.protocol) || url.origin !== options.base_url) throw new Error("base_url must be an HTTP(S) origin")
        config.base_url = url.origin
    }
    const diag = new_diagnostics()
    const model = load_site(options.root, config, diag, options.build_date, options.mode, options.force)
    model.sources?.capture_repositories(await options.repository_snapshots?.(model) ?? {})
    synthesize(model)
    const files: output_files = new Map()
    const { assets, expertise_by_lang, inline_css, runtime, themes } = await prepare_route_assets(model, files, options.mode)
    const cache = load_cache(options.root)
    const next_cache: Record<string, string> = {}
    const skipped_outputs = new Map<string, string | Uint8Array>()
    const choices = theme_choices({ model, page: model.pages[0], lang: config.default_language, expertise: null })
    const shared = shared_hash(model, inline_css + JSON.stringify(themes[config.default_theme]) + JSON.stringify(choices) + JSON.stringify(runtime) + options.build_date.toISOString().slice(0, 10), await render_source_hash(model))
    let skipped = 0
    for (const page of model.pages) {
        const expertise = expertise_by_lang.get(page.lang) ?? null
        const key = `page:${page.lang}:${page.path}`
        const expertise_key = expertise ? JSON.stringify({ ...expertise, stack_defs: [...expertise.stack_defs] }) : ""
        const hash = page_hash(model, page, shared, expertise_key, JSON.stringify(assets.page_styles.get(page) ?? []))
        const url = page_url(model, page)
        const names = page_route_names(url, config.render.spa_json)
        const cached = cache[key] === hash && names.every(name => cache[`out:${name}`] && cache[`out:${name}`] === disk_hash(output_file(options.out, name))) && !options.force
        next_cache[key] = hash
        if (cached) {
            skipped++
            for (const name of names) {
                skipped_outputs.set(name, readFileSync(output_file(options.out, name)))
                if (cache[`out:${name}`]) next_cache[`out:${name}`] = cache[`out:${name}`]
            }
            continue
        }
        render_page_routes(model, page, assets, expertise, files)
    }
    fail_on_errors(diag)
    const theme_colors = themes[config.default_theme].colors
    const brand = brand_colors(model, theme_colors)
    await render_metadata_routes({ model, files, colors: theme_colors, brand, inline_css, boot: runtime.boot }, options.only_check)
    render_resource_routes(model, files)
    model.sources?.save()
    if (options.only_check) {
        const report_files = new Map<string, string | Uint8Array>([...files].filter(([name]) => /\.(?:css|js|mjs)$/i.test(name)))
        report_files.set("inline/loading.css", inline_css); report_files.set("inline/bootstrap.js", runtime.boot)
        return { model, diag, written: [], skipped, pages: model.pages.length, report_files }
    }
    const expertise_media = new Set([...expertise_by_lang.values()].flatMap(data => data?.entries.flatMap(entry => [entry.media, entry.poster]) ?? []))
    await render_pwa_routes(options.root, files, skipped_outputs, config, expertise_media)
    const { written, hashes } = write_files(options.out, files)
    for (const [name, hash] of Object.entries(hashes)) next_cache[`out:${name}`] = hash
    // Prune only files in this output's previous manifest; never guess at owner files.
    const manifest_file = join(options.out, ".jazu_output.json")
    const previous: string[] = existsSync(manifest_file) ? JSON.parse(readFileSync(manifest_file, "utf8")) : []
    const current = Object.keys(next_cache).filter(key => key.startsWith("out:")).map(key => key.slice(4))
    const kept = new Set(current)
    for (const name of previous) {
        if (kept.has(name)) continue
        const target = output_file(options.out, name)
        if (existsSync(target) && statSync(target).isFile()) unlinkSync(target)
    }
    writeFileSync(manifest_file, JSON.stringify(current))
    for (const [name, hash] of Object.entries(cache)) if (!(name in next_cache) && name.startsWith("page:") === false && name.startsWith("out:") === false) next_cache[name] = hash
    save_cache(options.root, next_cache)
    return { model, diag, written, skipped, pages: model.pages.length }
}
