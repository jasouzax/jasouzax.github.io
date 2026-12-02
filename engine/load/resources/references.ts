/* Parse authored documents without executing HTML, JavaScript or network requests. */
import { parse } from "parse5"
import postcss from "postcss"
import { markdown_references } from "../../../shared/markdown.ts"

const css_unescape = (value: string) => value.replace(/\\([a-f\d]{1,6}\s?|.)/gi, (_match, code: string) => /^[a-f\d]{1,6}\s?$/i.test(code) ? String.fromCodePoint(Math.min(parseInt(code, 16) || 0xfffd, 0x10ffff)) : code)
function css_urls(value: string): string[] {
    const found: string[] = []
    for (let i = 0; i < value.length; i++) {
        if (value[i] === '"' || value[i] === "'") { const quote = value[i]; while (++i < value.length) { if (value[i] === "\\") i++; else if (value[i] === quote) break }; continue }
        if (value.slice(i, i + 2) === "/*") { const end = value.indexOf("*/", i + 2); i = end < 0 ? value.length : end + 1; continue }
        const open = /^(?:url)\s*\(/i.exec(value.slice(i))
        if (!open || i > 0 && /[\w-]/.test(value[i - 1])) continue
        i += open[0].length
        while (/\s/.test(value[i] ?? "") && i < value.length) i++
        const quote = ["'", '"'].includes(value[i]) ? value[i++] : undefined, start = i
        while (i < value.length) { if (value[i] === "\\") i += 2; else if (quote ? value[i] === quote : value[i] === ")") break; else i++ }
        found.push(css_unescape(value.slice(start, i).trim()))
    }
    return found
}
function css_references(source: string): string[] {
    const found: string[] = [], css = postcss.parse(source)
    css.walkDecls(declaration => { found.push(...css_urls(declaration.value)) })
    css.walkAtRules("import", rule => { const quoted = /^\s*(['"])(.*?)\1/.exec(rule.params); found.push(...(quoted ? [css_unescape(quoted[2])] : css_urls(rule.params))) })
    return found
}
function srcset_references(value: string): string[] {
    const found: string[] = []
    let cursor = 0
    while (cursor < value.length) {
        while (/[\s,]/.test(value[cursor])) cursor++
        const start = cursor
        while (cursor < value.length && !/\s/.test(value[cursor])) cursor++
        const token = value.slice(start, cursor), url = token.replace(/,+$/, "")
        if (url) found.push(url)
        if (token.endsWith(",")) continue
        while (cursor < value.length && value[cursor] !== ",") cursor++
        cursor++
    }
    return found
}
type HTML_Node = { nodeName: string, tagName?: string, attrs?: { name: string, value: string }[], childNodes?: HTML_Node[], content?: HTML_Node, value?: string }
export function document_references(source: string, extension: string): { references: string[], base?: string } {
    if ([".md", ".markdown"].includes(extension)) return { references: markdown_references(source) }
    if (extension === ".css") return { references: css_references(source) }
    const references: string[] = []
    let base: string | undefined
    const visit = (node: HTML_Node): void => {
        const attrs = Object.fromEntries((node.attrs ?? []).map(attr => [attr.name, attr.value]))
        if (node.tagName === "base") base ??= attrs.href
        else {
            const tags: Record<string, string[]> = { src: ["img", "script", "iframe", "audio", "video", "source", "track", "embed", "input", "frame"], poster: ["video"], data: ["object"], href: ["a", "area", "link", "image", "use", "feImage"] }
            for (const [key, names] of Object.entries(tags)) if (attrs[key] && names.includes(node.tagName ?? "")) references.push(attrs[key])
            if (attrs.srcset) references.push(...srcset_references(attrs.srcset))
            if (attrs.style) references.push(...css_references(`a{${attrs.style}}`))
            if (node.tagName === "style") references.push(...css_references((node.childNodes ?? []).map(child => child.value ?? "").join("")))
        }
        for (const child of node.childNodes ?? []) visit(child)
        if (node.content) visit(node.content)
    }
    visit(parse(source) as unknown as HTML_Node)
    return { references, base }
}
