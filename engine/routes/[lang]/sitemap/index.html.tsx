import type { site_model } from "../../../load/model.ts"
import { ui_text } from "../../../load/model.ts"
import { esc_attr } from "../../../../shared/util.ts"
export function sitemap_sources(model: site_model): { lang: string, xml: string }[] {
    return Object.keys(model.config.languages).filter(lang => !model.pages.some(page => page.path === "/sitemap" && page.lang === lang)).map(lang => {
        const name = esc_attr(ui_text(model, lang, "sitemap")), info = esc_attr(ui_text(model, lang, "sitemap_info"))
        return { lang, xml: `<page path="/sitemap" lang="${lang}" name="${name}" info="${info}" noindex="true" menu="false"><hero name="${name}" info="${info}"/></page>` }
    })
}
