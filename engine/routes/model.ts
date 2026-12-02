/* Compose generated page models before rendering and hashing. */
import type { site_model } from "../load/model.ts"
import { ui_text } from "../load/model.ts"
import { parse_xml } from "../../shared/content/xml.ts"
import { validate_roots } from "../../shared/content/schema.ts"
import { esc_attr, unique } from "../../shared/util.ts"
import { sitemap_sources } from "./[lang]/sitemap/index.html.tsx"
// Pages every site has and nobody writes: a sitemap in each language, and one 404. A static host serves a single 404.html whatever
// the language of the missing URL, so that page speaks every configured language (the default first).
export function synthesize(model: site_model): void {
    const languages = Object.keys(model.config.languages)
    const sources = sitemap_sources(model)
    if (!model.pages.some(page => page.path === "/404")) {
        const lang = model.config.default_language
        const name = esc_attr(unique(languages.map(code => ui_text(model, code, "not_found"))).join(" / "))
        const info = esc_attr(languages.map(code => ui_text(model, code, "not_found_info")).join(" "))
        sources.push({ lang, xml: `<page path="/404" name="${name}" info="${info}" noindex="true" menu="false"><hero name="${name}" info="${info}"/></page>` })
    }
    for (const source of sources) {
        const roots = parse_xml(source.xml, "<generated>")
        validate_roots(roots, model.diag)
        const node = roots[0]
        node.children[0].children = model.pages.filter(page => page.lang === source.lang && page.node.attrs.menu !== "false").map(page => ({
            tag: "item", attrs: { name: page.name, text: page.info, link: page.path }, children: [], text: "", line: 0, file: "<generated>", parent: node.children[0],
        }))
        model.pages.push({ path: node.attrs.path, lang: source.lang, name: node.attrs.name, info: node.attrs.info ?? "", rank: null, noindex: true, icon: "", node, file: "<generated>" })
    }
}

