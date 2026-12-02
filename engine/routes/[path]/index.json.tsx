/* SPA payloads sit beside their canonical documents, except the host's 404. */
export function json_name(url: string): string | undefined {
    if (url === "/404") return undefined
    return url === "/" ? "index.json" : `${url.slice(1)}/index.json`
}
export function page_json(rendered: { json: unknown }): string { return JSON.stringify(rendered.json) }
