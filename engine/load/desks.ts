/** Public tool pages are generated from executable routes, never command-name stubs. */
import type { site_model } from "./model.ts"
import { element } from "../tags/objects.ts"
import { conversion_catalog as converters, conversion_route as route, media_formats } from "../../shared/conversions.ts"
export const desk_formats: Record<string, string> = {
    png: "image/png", jpeg: "image/jpeg", jpg: "image/jpeg", webp: "image/webp", bmp: "image/bmp", avif: "image/avif", svg: "image/svg+xml", ico: "image/x-icon",
    pdf: "application/pdf", csv: "text/csv", json: "application/json", tsv: "text/tab-separated-values", ...Object.fromEntries(media_formats),
}
export function expand_desks(model: site_model): void {
    for (const base of model.pages.filter(page => page.path === "/desk")) {
        const add = (slug: string, name: string, mime: string, attrs: Record<string, string> = {}, window_attrs?: Record<string, string>[]) => {
            const path = `/desk/${slug}`
            if (model.pages.some(page => page.lang === base.lang && page.path === path)) return
            const source = base.node, windows = window_attrs ? window_attrs.map(attrs => element("window", attrs, source)) : [element("window", {}, source), element("window", { split: "1", type: mime, view: "true", ...(attrs.editor ? { edit: "true" } : {}) }, source)]
            if (slug === "pdf-merge") windows.splice(1, 0, element("window", {}, source))
            if (slug === "network") windows.splice(1)
            if (!attrs.environment && slug !== "network") for (const window of windows) window.attrs.files = "true"
            const desk = element("desk", { name, auto: "true", workflow: slug, ...attrs }, source, windows)
            const node = element("page", { path, lang: base.lang, name, info: `${name} with local browser tools.`, menu: "false" }, source, [desk])
            model.pages.push({ ...base, path, name, info: node.attrs.info, node, rank: null })
        }
        const japanese = base.lang === "ja"
        add("convert", japanese ? "ファイル変換" : "Convert File", "", {}, [{}, { split: "1", view: "true" }])
        add("edit", japanese ? "ファイル編集" : "Edit File", "", {}, [{ edit: "true" }])
        add("view", japanese ? "ファイル表示" : "View File", "", {}, [{ view: "true" }])
        add("compare", japanese ? "ファイル比較" : "Compare File", "", {}, [{}, { split: "1" }])
        for (const [from, source] of Object.entries(desk_formats)) for (const [to, target] of Object.entries(desk_formats)) {
            if (from !== to && source !== target && route(converters, source, target)) add(`${from}-to-${to}`, `${from.toUpperCase()} to ${to.toUpperCase()}`, target)
        }
        for (const [kind, mime] of [["image", "image/png"], ["video", "video/mp4"], ["audio", "audio/mpeg"]]) {
            for (const operation of kind === "image" ? ["compress", "resize", "crop", "rotate", "flip", "editor"] : ["compress", "trimmer", "editor"]) {
                add(`${kind}-${operation}`, `${kind} ${operation}`, kind === "image" && operation === "compress" ? "image/webp" : mime, ["editor", "trimmer"].includes(operation) ? { editor: "true" } : {})
            }
        }
        for (const operation of ["merge", "split", "rotate", "compress"]) add(`pdf-${operation}`, `PDF ${operation}`, "application/pdf")
        add("python", "Python", "", { environment: "python" })
        add("c", "C", "", { environment: "c" })
        add("network", "Network", "", { network: "true" })
    }
}
