/* All generated route families enter the build through this dist-mirroring registry. */
import type { site_model, page } from "../load/model.ts"
import { page_url } from "../load/model.ts"
import type { page_assets } from "../tags/page.tsx"
import type { expertise_model } from "../tags/expertise/model.ts"
import type { output_files } from "../style/theme.ts"
import { synthesize } from "./model.ts"
import { prepare_assets } from "./assets/[path].tsx"
import { html_name, render_page } from "./[path]/index.html.tsx"
import { json_name, page_json } from "./[path]/index.json.tsx"
import type { Route, Route_Context } from "./types.ts"
import { generate as manifest } from "./manifest.webmanifest.tsx"
import { generate as manifest_alias } from "./manifest.json.tsx"
import { generate as llms } from "./llms.txt.tsx"
import { generate as llms_full } from "./llms-full.txt.tsx"
import { generate as security } from "./security.txt.tsx"
import { generate as rss } from "./[lang]/blogs/rss.xml.tsx"
import { generate as atom } from "./[lang]/blogs/atom.xml.tsx"
import { generate as icons } from "./icons/[name].tsx"
import { generate as covers } from "./og/[name].png.tsx"
import { generate as icon } from "./icon.svg.tsx"
import { generate as favicon } from "./favicon.ico.tsx"
import { generate as touch_icon } from "./apple-touch-icon.png.tsx"
import { generate as security_alias } from "./.well-known/security.txt.tsx"
import { generate as resources } from "./[resource].tsx"
import { project_git } from "./projects/git.json.tsx"
import { pwa_files } from "./sw.js.ts"
import { sitemap_xml } from "./sitemap.xml.tsx"
import { robots_txt } from "./robots.txt.tsx"
import { headers_file } from "./_headers.tsx"
import { redirects_file } from "./_redirects.tsx"
import { inline_script_hash } from "../seo/head.tsx"

export const generated_routes = Object.freeze({
    model: { source: "[lang]/sitemap/index.html.tsx", generate: synthesize },
    assets: { source: "assets/[path].tsx", generate: prepare_assets },
    projects: { source: "projects/git.json.tsx", generate: project_git },
    resources: { source: "[resource].tsx", generate: resources },
    pwa: { source: "sw.js.ts", generate: pwa_files },
    html: { source: "[path]/index.html.tsx", name: html_name, render: render_page },
    json: { source: "[path]/index.json.tsx", name: json_name, render: page_json },
    metadata: [
        { source: "sitemap.xml.tsx", generate: ({ model, files }) => { files.set("sitemap.xml", sitemap_xml(model)) } },
        { source: "[lang]/blogs/rss.xml.tsx", generate: rss },
        { source: "[lang]/blogs/atom.xml.tsx", generate: atom },
        { source: "robots.txt.tsx", generate: ({ model, files }) => { files.set("robots.txt", robots_txt(model)) } },
        { source: "_headers.tsx", generate: ({ model, files, inline_css, boot }) => { files.set("_headers", headers_file([inline_script_hash(boot)], [inline_script_hash(inline_css)], model.config.base_url, model.config.serve.onion)) } },
        { source: "_redirects.tsx", generate: ({ files }) => { files.set("_redirects", redirects_file()) } },
        { source: "manifest.webmanifest.tsx", generate: manifest },
        { source: "manifest.json.tsx", generate: manifest_alias },
        { source: "llms.txt.tsx", generate: llms },
        { source: "llms-full.txt.tsx", generate: llms_full },
        { source: "security.txt.tsx", generate: security },
        { source: ".well-known/security.txt.tsx", generate: security_alias },
    ] satisfies Route[],
    media: [
        { source: "icon.svg.tsx", generate: icon },
        { source: "favicon.ico.tsx", generate: favicon },
        { source: "apple-touch-icon.png.tsx", generate: touch_icon },
        { source: "icons/[name].tsx", generate: icons },
        { source: "og/[name].png.tsx", generate: covers },
    ] satisfies Route[],
})
export { synthesize }
export async function prepare_route_assets(model: site_model, files: output_files, mode: "production" | "development") {
    generated_routes.projects.generate(model, files)
    return generated_routes.assets.generate(model, files, mode)
}
export const render_resource_routes = generated_routes.resources.generate
export const render_pwa_routes = generated_routes.pwa.generate
export async function render_metadata_routes(context: Route_Context, only_check: boolean): Promise<void> {
    for (const route of generated_routes.metadata) await route.generate(context)
    if (!only_check) for (const route of generated_routes.media) await route.generate(context)
}
export function page_route_names(url: string, spa_json: boolean): string[] {
    const json = spa_json ? generated_routes.json.name(url) : undefined
    return [generated_routes.html.name(url), ...(json ? [json] : [])]
}
export function render_page_routes(model: site_model, page: page, assets: page_assets, expertise: expertise_model | null, files: output_files): void {
    const url = page_url(model, page), rendered = generated_routes.html.render(model, page, assets, { expertise })
    files.set(generated_routes.html.name(url), rendered.html)
    const json = model.config.render.spa_json ? generated_routes.json.name(url) : undefined
    if (json) files.set(json, generated_routes.json.render(rendered))
}
