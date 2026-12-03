import { readdirSync, statSync, existsSync, lstatSync } from "node:fs"
import { join, relative } from "node:path"
import type { xml_node } from "../../shared/content/xml.ts"
import { where_of, walk_nodes } from "../../shared/content/xml.ts"
import { validate_roots, is_true } from "../../shared/content/schema.ts"
import type { diagnostics } from "../../shared/diag.ts"
import { report_error, report_warning } from "../../shared/diag.ts"
import type { site_config } from "../../shared/config.ts"
import type { icon_registry } from "../style/icons.ts"
import { icon_map, icon_chars } from "../style/icons.ts"
import { year_fraction } from "../helper/dates.ts"
import { normalize_path, parent_path, path_depth } from "../../shared/util.ts"
import { expand_objects } from "../tags/objects.ts"
import { expand_desks } from "./desks.ts"
import { collect_resources } from "./resources/collect.ts"
import { private_resources } from "./resources/private.ts"
import { collect_transitive_resources } from "./resources/transitive.ts"
import { configured_resource } from "./resources.ts"
import { project_declarations } from "../../shared/content/pipeline.ts"
import { Source_Manifest } from "./manifest.ts"

export type page = {
    path: string
    lang: string
    name: string
    info: string
    rank: number | null
    noindex: boolean
    icon: string
    node: xml_node
    file: string
}

export type site_model = {
    config: site_config
    root: string
    content_dir: string
    pages: page[]
    themes: xml_node[]
    objects: xml_node[]
    prints: xml_node[]
    plugins: xml_node[]
    resources: Map<string, string>
    private_resources?: Set<string>
    resource_dependencies?: Map<string, Set<string>>
    resource_bases?: Map<xml_node, string>
    inline_resources?: { source: string, url: string, text: string, extension: string }[]
    icons: icon_registry
    diag: diagnostics
    now: number
    build_date: Date
    mode: "production" | "development"
    sources?: Source_Manifest
}

function list_xml(dir: string): string[] {
    if (!existsSync(dir)) return []
    const found: string[] = []
    for (const name of readdirSync(dir).sort()) {
        const full = join(dir, name)
        if (lstatSync(full).isSymbolicLink()) continue
        if (statSync(full).isDirectory()) found.push(...list_xml(full))
        else if (name.endsWith(".xml")) found.push(full)
    }
    return found
}

export function source_files(content_dir: string): string[] {
    return list_xml(content_dir)
}

export function ui_text(model: site_model, lang: string, key: string): string {
    return model.config.languages[lang]?.[key] ?? model.config.languages[model.config.default_language]?.[key] ?? key
}

export function icon_of(model: site_model, value: string | undefined, where: string): string {
    return icon_chars(value, model.icons, name => report_warning(model.diag, where, `unknown icon token [${name}]`)).replace(/\ufdd0/g, "[")
}

function make_page(node: xml_node, root: string): page {
    const path = normalize_path(node.attrs.path ?? "/")
    const rank = node.attrs.rank === undefined ? null : Number(node.attrs.rank)
    return {
        path,
        lang: node.attrs.lang ?? "en",
        name: node.attrs.name ?? path,
        info: node.attrs.info ?? "",
        rank: Number.isFinite(rank) ? rank : null,
        noindex: is_true(node.attrs.noindex),
        icon: node.attrs.icon ?? "",
        node,
        file: relative(root, node.file),
    }
}

export function load_site(root: string, config: site_config, diag: diagnostics, build_date: Date, mode: "production" | "development" = "production", force_parse = false): site_model {
    const content_dir = join(root, "content")
    const model: site_model = {
        config, root, content_dir, pages: [], themes: [], objects: [], prints: [], plugins: [], resources: new Map(), diag, build_date, mode, now: year_fraction(build_date),
        icons: { start: "E000", icons: icon_map(config.icons) },
    }
    const sources = model.sources = new Source_Manifest(root, force_parse)
    for (const file of source_files(content_dir)) {
        const roots = sources.xml(file)
        model.private_resources = private_resources(content_dir, roots, model.private_resources)
        validate_roots(roots, diag)
        for (const node of roots) {
            walk_nodes(node, child => {
                for (const name of ["text", "name", "info", "data"]) if (child.attrs[name]) {
                    child.attrs[name] = icon_chars(child.attrs[name], model.icons, token => report_warning(diag, where_of(child), `unknown icon token [${token}]`)).replace(/\ufdd0/g, "[")
                }
            })
            if (["page", "project", "event", "blog"].includes(node.tag)) node.attrs.lang ??= config.default_language
            if (node.tag === "page") model.pages.push(make_page(node, root))
            if (node.tag === "theme") model.themes.push(node)
            if (["project", "event", "blog"].includes(node.tag)) model.objects.push(node)
            if (node.tag === "print") model.prints.push(node)
            if (node.tag === "plugin") model.plugins.push(node)
        }
    }
    sources.save()
    try { project_declarations(model.objects) } catch (error) { report_error(diag, "project catalog", (error as Error).message) }
    for (const name of ["signature", "icon", "favicon"] as const) {
        if (config.resources[name] && !configured_resource(model, name)) report_warning(diag, "config.json", `resources.${name}: missing or unsafe content resource ${config.resources[name]}`)
    }
    expand_objects(model)
    expand_desks(model)
    collect_resources(model)
    collect_transitive_resources(model)
    check_pages(model)
    return model
}

function check_pages(model: site_model): void {
    const seen = new Set<string>()
    for (const page of model.pages) {
        const key = `${page.lang}:${page.path}`
        if (seen.has(key)) report_error(model.diag, where_of(page.node), `duplicate page ${page.path} (${page.lang})`)
        seen.add(key)
        if (!Object.keys(model.config.languages).includes(page.lang)) report_warning(model.diag, where_of(page.node), `language ${page.lang} is not in config.languages`)
    }
}

export function pages_in(model: site_model, lang: string): page[] {
    return model.pages.filter(page => page.lang === lang)
}

export function find_page(model: site_model, path: string, lang: string): page | undefined {
    return model.pages.find(page => page.path === path && page.lang === lang)
}

export function page_url(model: site_model, page: page): string {
    if (page.lang === model.config.default_language) return page.path
    return page.path === "/" ? `/${page.lang}` : `/${page.lang}${page.path}`
}

export function localize(model: site_model, lang: string, href: string): string {
    if (!href.startsWith("/") || href.startsWith("//")) return href
    const target = find_page(model, normalize_path(href.split("#")[0]), lang)
    if (!target) return href
    return page_url(model, target) + (href.includes("#") ? "#" + href.split("#")[1] : "")
}

export function order_pages(items: page[]): page[] {
    return [...items].sort((a, b) => {
        if (a.rank !== null && b.rank === null) return -1
        if (a.rank === null && b.rank !== null) return 1
        if (a.rank !== null && b.rank !== null && a.rank !== b.rank) return b.rank - a.rank
        return a.name.localeCompare(b.name)
    })
}

export function crumb_chain(model: site_model, current: page): page[] {
    const chain: page[] = []
    let path = current.path
    while (true) {
        const found = find_page(model, path, current.lang)
        if (found) chain.unshift(found)
        if (path === "/") break
        path = parent_path(path)
    }
    return chain
}

export function in_menu(page: page): boolean {
    return page.node.attrs.menu !== "false"
}

export function menu_pages(model: site_model, container_path: string, lang: string): page[] {
    const depth = path_depth(container_path)
    const prefix = container_path === "/" ? "/" : container_path + "/"
    const children = pages_in(model, lang).filter(page => page.path !== container_path && in_menu(page) && page.path.startsWith(prefix) && path_depth(page.path) === depth + 1)
    const self = find_page(model, container_path, lang)
    return [...(self ? [self] : []), ...order_pages(children)]
}

export function has_section(page: page, tag: string): boolean {
    return page.node.children.some(child => child.tag === tag)
}

export function section_of(page: page, tag: string): xml_node | undefined {
    return page.node.children.find(child => child.tag === tag)
}
