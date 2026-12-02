import { atom_xml } from "../../blogs/atom.xml.tsx"
import { feed_path } from "../../../seo/rss.ts"
import type { Route_Context } from "../../types.ts"
export function generate({ model, files }: Route_Context): void {
    for (const lang of Object.keys(model.config.languages)) files.set(feed_path(model, lang, "atom").slice(1), atom_xml(model, lang))
}
