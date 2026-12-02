/* Canonical document output for each authored or generated page. */
import { render_page } from "../../tags/page.tsx"
import { root_html } from "../index.html.tsx"
import { not_found_html } from "../404.html.tsx"
export { render_page }
export function html_name(url: string): string {
    if (url === "/404") return not_found_html
    return url === "/" ? root_html : `${url.slice(1)}/index.html`
}
