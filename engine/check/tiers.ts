/* Curated feature availability from MDN browser-compat-data, verified 2026-12-03. No network access at check time. */
import postcss from "postcss"
export type tier_feature = { name: string, pattern: RegExp, kind: "css" | "javascript", tier: number, chrome: number | false, firefox: number | false, safari: number | false, fallback: string, source: string }
const bcd = "https://github.com/mdn/browser-compat-data/blob/main/"
export const tier_features: tier_feature[] = [
    { name: ":has()", pattern: /:has\(/, kind: "css", tier: 2, chrome: 105, firefox: 121, safari: 15.4, fallback: "relationship-dependent styling is omitted; ordinary links remain available", source: bcd + "css/selectors/has.json" },
    { name: ":where()", pattern: /:where\(/, kind: "css", tier: 1, chrome: 88, firefox: 78, safari: 14, fallback: "affected scoped rules are omitted; native document styling remains", source: bcd + "css/selectors/where.json" },
    { name: "scroll-driven animation", pattern: /animation-timeline/, kind: "css", tier: 2, chrome: 115, firefox: 159, safari: 26, fallback: "scroll animations are omitted; slider arrows remain available", source: bcd + "css/properties/animation-timeline.json" },
    { name: "@property", pattern: /@property/, kind: "css", tier: 2, chrome: 85, firefox: 128, safari: 16.4, fallback: "custom properties remain unregistered and their interpolation is omitted", source: bcd + "css/at-rules/property.json" },
    { name: "dynamic viewport units", pattern: /[\d.](?:dvh|svh|lvh)\b/, kind: "css", tier: 1, chrome: 108, firefox: 101, safari: 15.4, fallback: "unsupported declarations are omitted; earlier height declarations apply", source: bcd + "css/types/length.json" },
    { name: "color-mix()", pattern: /color-mix\(/, kind: "css", tier: 2, chrome: 111, firefox: 113, safari: 16.2, fallback: "unsupported declarations are omitted; earlier color declarations apply", source: bcd + "css/types/color.json" },
    { name: "WebAssembly", pattern: /\bWebAssembly\s*[.\[]/, kind: "javascript", tier: 3, chrome: 57, firefox: 52, safari: 11, fallback: "static pages remain available; WASM programs require this capability", source: bcd + "webassembly/api.json" },
    { name: "origin-private filesystem", pattern: /\.getDirectory\s*\(/, kind: "javascript", tier: 3, chrome: 86, firefox: 111, safari: 15.2, fallback: "persistent browser filesystem actions depend on capability detection", source: bcd + "api/StorageManager.json" },
    { name: "directory picker", pattern: /\bshowDirectoryPicker\b/, kind: "javascript", tier: 3, chrome: 86, firefox: false, safari: false, fallback: "use file upload or the available local host bridge", source: bcd + "api/Window.json" },
    { name: "OffscreenCanvas", pattern: /\bOffscreenCanvas\b/, kind: "javascript", tier: 3, chrome: 69, firefox: 105, safari: 16.4, fallback: "worker canvas operations depend on capability detection", source: bcd + "api/OffscreenCanvas.json" },
]
export type Capability_Match = { feature: tier_feature, files: string[] }
const unquoted = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "")
function css_features(source: string): string {
    const pieces: string[] = [], root = postcss.parse(source)
    root.walkRules(rule => { pieces.push(unquoted(rule.selector)) })
    root.walkDecls(declaration => { pieces.push(declaration.prop, unquoted(declaration.value)) })
    root.walkAtRules(rule => { pieces.push("@" + rule.name) })
    return pieces.join("\n")
}
export function capability_report(files: ReadonlyMap<string, string | Uint8Array>): Capability_Match[] {
    const matches = new Map<tier_feature, Set<string>>()
    for (const [name, value] of files) {
        const kind = /\.css$/i.test(name) ? "css" : /\.(?:js|mjs)$/i.test(name) ? "javascript" : undefined
        if (!kind) continue
        const text = typeof value === "string" ? value : new TextDecoder().decode(value), source = kind === "css" ? css_features(text) : text
        for (const feature of tier_features) if (feature.kind === kind && feature.pattern.test(source)) {
            const found = matches.get(feature) ?? new Set<string>(); found.add(name); matches.set(feature, found)
        }
    }
    return tier_features.flatMap(feature => matches.has(feature) ? [{ feature, files: [...matches.get(feature)!].sort() }] : [])
}
export function tier_report(css: string): string[] {
    const version = (value: number | false) => value === false ? "unsupported" : String(value)
    return capability_report(new Map([["input.css", css]])).map(({ feature }) => `${feature.name}: chrome ${version(feature.chrome)}, firefox ${version(feature.firefox)}, safari ${version(feature.safari)} (tier ${feature.tier}) -> ${feature.fallback}`)
}
