import { rss_xml } from "../../blogs/rss.xml.tsx"
import { feed_path } from "../../../seo/rss.ts"
import type { Route_Context } from "../../types.ts"
export function generate({ model, files }: Route_Context): void {
    for (const lang of Object.keys(model.config.languages)) files.set(feed_path(model, lang, "rss").slice(1), rss_xml(model, lang))
}
