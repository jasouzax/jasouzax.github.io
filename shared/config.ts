import { existsSync, readFileSync } from "node:fs"
import { resolve } from "node:path"
import { validate_nodes, validate_serve, serve_defaults, type Node_Config, type Serve_Config } from "./nodes.ts"
import { validate_config_input } from "./config/validate.ts"

export type seo_config = {
    description: string
    keywords: string[]
    twitter: string
    entity: "Person" | "Organization"
    short_name: string
    theme_color: string
    background_color: string
    brand: { background: string, foreground: string }
    status_bar: "default" | "black" | "black-translucent"
    lastmod: "attr" | "build" | "none"
    locales: Record<string, string>
    manifest: { display: string, orientation: string, categories: string[], shortcuts: number }
    robots: { default: string, disallow: string[], ai_bots: "allow" | "disallow" }
    security: { contact: string[], expires_months: number, policy: string, encryption: string, acknowledgments: string, hiring: string }
    llms: { summary: string, full: boolean }
}

export type site_config = {
    base_url: string
    resources: { signature: string, icon: string, favicon: string }
    pack: { exclude: string[] }
    languages: Record<string, Record<string, string>>
    default_language: string
    slots: Record<string, number>
    slot_digits: number
    default_theme: string
    themes: string[] | "all"
    font_formats: string[]
    render: { ssg: boolean, spa_json: boolean, incremental: boolean, isomorphic: boolean, ssr: boolean }
    dropdown_limit: number
    rebuild_present_monthly: boolean
    sfx: { enabled_default: boolean }
    site_name: string
    google_client_id: string
    owner: { name: string, email: string, location: string, github: string }
    deploy: { pages_project: string, worker_name: string }
    seo: seo_config
    icons: Record<string, string>
    servers: Node_Config[]
    serve: Serve_Config
    pwa: { enabled: boolean, exclude_expertise_media: boolean, exclude_prefixes: string[], notifications: boolean }
}

export const default_config: site_config = {
    base_url: "https://example.com",
    resources: { signature: "", icon: "", favicon: "" },
    pack: { exclude: [] },
    languages: { en: {}, ja: {} },
    default_language: "en",
    slots: { background_entity: 10, foreground_entity: 10 },
    slot_digits: 2,
    default_theme: "default",
    themes: "all",
    font_formats: ["colrv0", "woff2", "woff"],
    render: { ssg: true, spa_json: true, incremental: true, isomorphic: true, ssr: false },
    dropdown_limit: 10,
    rebuild_present_monthly: true,
    sfx: { enabled_default: false },
    site_name: "JAZU",
    google_client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    owner: { name: "", email: "", location: "", github: "" },
    deploy: { pages_project: "jazu", worker_name: "jazu_router" },
    icons: {},
    servers: [],
    serve: { ...serve_defaults },
    pwa: { enabled: false, exclude_expertise_media: true, exclude_prefixes: ["/assets/wasm/"], notifications: true },
    seo: {
        description: "",
        keywords: [],
        twitter: "",
        entity: "Person",
        short_name: "",
        theme_color: "",
        background_color: "",
        brand: { background: "", foreground: "" },
        status_bar: "default",
        lastmod: "attr",
        locales: { en: "en_US", fr: "fr_FR", es: "es_ES", de: "de_DE", it: "it_IT", pt: "pt_BR", nl: "nl_NL", sv: "sv_SE", pl: "pl_PL", tr: "tr_TR", ru: "ru_RU", ar: "ar_AR", he: "he_IL", hi: "hi_IN", id: "id_ID", ms: "ms_MY", vi: "vi_VN", th: "th_TH", ja: "ja_JP", ko: "ko_KR", zh: "zh_CN", tl: "tl_PH", fil: "fil_PH", ceb: "ceb_PH" },
        manifest: { display: "standalone", orientation: "any", categories: [], shortcuts: 4 },
        robots: { default: "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1", disallow: ["/work"], ai_bots: "allow" },
        security: { contact: [], expires_months: 11, policy: "", encryption: "", acknowledgments: "", hiring: "" },
        llms: { summary: "", full: true },
    },
}

export type Config_Source = { file?: string, overrides?: Record<string, string> }
export function apply_overrides(input: Record<string, any>, overrides: Record<string, string>): Record<string, any> {
    const result = structuredClone(input)
    for (const [key, value] of Object.entries(overrides)) {
        const parts = key.split(".")
        if (parts.some(part => !/^[a-zA-Z0-9_]+$/.test(part) || ["__proto__", "prototype", "constructor"].includes(part))) throw new Error("Invalid configuration override path")
        let target = result
        for (const part of parts.slice(0, -1)) { if (!target[part] || typeof target[part] !== "object") target[part] = {}; target = target[part] }
        let parsed: unknown = value
        try { parsed = JSON.parse(value) } catch { /* unquoted strings remain strings */ }
        target[parts.at(-1)!] = parsed
    }
    return result
}
export async function load_config(root: string, source: Config_Source = {}): Promise<site_config> {
    const file = resolve(root, source.file ?? "config.json")
    if (!existsSync(file)) throw new Error("Missing config.json; see README.md")
    return resolve_config(JSON.parse(readFileSync(file, "utf8")), source.overrides)
}
export function resolve_config(input: Record<string, any>, overrides: Record<string, string> = {}): site_config {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Configuration must be an object")
    const given = apply_overrides(input, overrides)
    if (Object.hasOwn(given, "personal_server")) throw new Error("personal_server is retired; configure the servers list instead")
    validate_config_input(given, default_config)
    const defaults = structuredClone(default_config)
    const merged: site_config = { ...defaults, ...given,
        resources: { ...defaults.resources, ...given.resources },
        pack: { ...defaults.pack, ...given.pack },
        pwa: { ...defaults.pwa, ...given.pwa },
        owner: { ...defaults.owner, ...given.owner },
        deploy: { ...defaults.deploy, ...given.deploy },
        serve: { ...serve_defaults, ...given.serve },
        render: { ...defaults.render, ...given.render }, seo: merge_seo(given.seo, defaults.seo) }
    if (!merged.languages || Array.isArray(merged.languages) || typeof merged.languages !== "object" || Object.values(merged.languages).some(strings => !strings || typeof strings !== "object" || Array.isArray(strings) || Object.values(strings).some(value => typeof value !== "string"))) throw new Error("languages must map language ids to string dictionaries")
    if (Object.values(merged.resources).some(value => typeof value !== "string")) throw new Error("resources must contain content-relative file paths")
    validate_nodes(merged.servers)
    validate_serve(merged.serve)
    if (!Array.isArray(merged.pack.exclude) || merged.pack.exclude.some(value => typeof value !== "string" || !value)) throw new Error("pack.exclude must be an array of project-relative paths")
    merged.base_url = String(merged.base_url).trim().replace(/\/+$/, "")
    if ([merged.pwa.enabled, merged.pwa.exclude_expertise_media, merged.pwa.notifications].some(value => typeof value !== "boolean") || !Array.isArray(merged.pwa.exclude_prefixes) || merged.pwa.exclude_prefixes.some(value => typeof value !== "string" || !value.startsWith("/") || value.includes("..") || value.includes("?"))) throw new Error("pwa requires boolean settings and absolute exclude_prefixes")
    const origin = new URL(merged.base_url)
    if (origin.origin !== merged.base_url || !["https:", "http:"].includes(origin.protocol)) throw new Error("config.base_url must be an HTTP(S) origin")
    if (!Object.hasOwn(merged.languages, merged.default_language)) throw new Error("default_language must be in languages")
    if (!merged.default_theme || (merged.themes !== "all" && !merged.themes.includes(merged.default_theme))) throw new Error("default_theme must be selected in themes")
    const keys = new Set(Object.values(merged.languages).flatMap(strings => Object.keys(strings)))
    const missing: string[] = []
    for (const [language, strings] of Object.entries(merged.languages)) {
        const absent = [...keys].filter(key => !Object.hasOwn(strings, key))
        for (const key of absent) Object.defineProperty(strings, key, { value: `[missing:${language}:${key}]`, enumerable: true, writable: true, configurable: true })
        if (absent.length) missing.push(`${language}: ${absent.join(", ")}`)
    }
    if (missing.length) console.warn(`[config] Missing UI translations (${missing.join("; ")}); using [missing:language:key] placeholders`)
    return merged
}
// config.json may give a partial `seo` block: nested groups are merged one level deep so `seo: { robots: { disallow: [] } }` keeps the other defaults.
function merge_seo(given: Partial<seo_config> | undefined, base: seo_config): seo_config {
    if (!given) return base
    return {
        ...base, ...given,
        brand: { ...base.brand, ...given.brand },
        locales: { ...base.locales, ...given.locales },
        manifest: { ...base.manifest, ...given.manifest },
        robots: { ...base.robots, ...given.robots },
        security: { ...base.security, ...given.security },
        llms: { ...base.llms, ...given.llms },
    }
}
