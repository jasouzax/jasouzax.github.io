import { existsSync, readFileSync, realpathSync, statSync } from "node:fs"
import { dirname, extname, resolve } from "node:path"
import type { site_model } from "../model.ts"
import { inside } from "../../../shared/paths.ts"
import { report_error, report_warning } from "../../../shared/diag.ts"
import { document_references } from "./references.ts"

export function collect_transitive_resources(model: site_model): void {
    const boundary = realpathSync(model.content_dir), visited = new Set<string>(), dependencies = model.resource_dependencies ??= new Map<string, Set<string>>()
    const documents = new Set([".md", ".markdown", ".html", ".htm", ".css", ".svg"])
    const private_path = (path: string) => path.split(/[\\/]/).some(part => part.startsWith(".") || ["user_data", "node_modules"].includes(part) || /\.(?:onion|tfstate|tfvars|tfplan)$/.test(part))
    const scan = (url: string, source: string, depth: number, text?: string, type?: string): void => {
        const key = `${url}\0${realpathSync(source)}`, extension = type ?? extname(source).toLowerCase()
        if (visited.has(key) || !documents.has(extension)) return
        if (depth > 32 || visited.size >= 4096 || (text !== undefined ? Buffer.byteLength(text) : statSync(source).size) > 4 * 1024 * 1024) { report_error(model.diag, source, "resource discovery exceeds the document size or traversal limit"); return }
        visited.add(key)
        let parsed: ReturnType<typeof document_references>
        try { parsed = document_references(text ?? readFileSync(source, "utf8"), extension) }
        catch { report_error(model.diag, source, "cannot parse referenced document resources"); return }
        for (const reference of parsed.references) {
            if (!reference || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\?)/i.test(reference)) continue
            try {
                const document_url = new URL(url, "https://jazu.invalid"), base_url = parsed.base ? new URL(parsed.base, document_url) : document_url, target = new URL(reference, base_url)
                if (target.origin !== document_url.origin) continue
                let reference_path = decodeURIComponent(reference.split(/[?#]/)[0]), path = decodeURIComponent(target.pathname)
                if (path.startsWith("/api/")) continue
                if (model.pages.some(page => (path.replace(/\/$/, "") || "/") === (page.lang === model.config.default_language ? page.path : `/${page.lang}${page.path === "/" ? "" : page.path}`))) continue
                if (private_path(path) || private_path(reference_path.replace(/(?:^|\/)\.{1,2}(?=\/|$)/g, "")) || /[\x00-\x1f\\]/.test(reference_path)) throw Error("unsafe")
                let source_base = dirname(source)
                if (parsed.base) {
                    const base_path = decodeURIComponent(parsed.base.split(/[?#]/)[0])
                    source_base = resolve(base_path.startsWith("/") ? boundary : source_base, base_path.replace(/^\//, ""))
                    if (!parsed.base.endsWith("/")) source_base = dirname(source_base)
                }
                let file = model.resources.get(path) ?? resolve(reference_path.startsWith("/") ? boundary : source_base, reference_path.replace(/^\//, ""))
                if (!inside(boundary, file)) throw Error("unsafe")
                if (existsSync(file) && statSync(file).isDirectory()) { file = resolve(file, "index.html"); path = path.replace(/\/?$/, "/index.html") }
                if (!existsSync(file) || !statSync(file).isFile()) { report_warning(model.diag, source, `missing referenced resource ${reference}`); continue }
                file = realpathSync(file)
                if (!inside(boundary, file) || private_path(file.slice(boundary.length + 1)) || model.private_resources?.has(file)) throw Error("unsafe")
                if (model.resources.has(path) && realpathSync(model.resources.get(path)!) !== file) { report_error(model.diag, source, `resource collision at ${path}`); continue }
                model.resources.set(path, file)
                const children = dependencies.get(source) ?? new Set<string>(); children.add(file); dependencies.set(source, children)
                scan(path, file, depth + 1)
            } catch { report_error(model.diag, source, "referenced resource escapes public content or points to private data") }
        }
    }
    for (const [url, source] of [...model.resources]) scan(url, source, 0)
    for (const document of model.inline_resources ?? []) scan(document.url, document.source, 0, document.text, document.extension)
}
