/* Preview public HTML against its published document URL without modifying the editable source. */
export function html_preview(source: string, path: string, origin: string, parser?: DOMParser): string {
    if (!/^(?:file:\/\/)?\/srv\//.test(path)) return source
    const url = new URL(path.replace(/^file:\/\//, ""), origin)
    const document = (parser ?? new DOMParser()).parseFromString(source, "text/html")
    let base = document.querySelector("base[href]") as HTMLBaseElement | null
    const target = base ? new URL(base.getAttribute("href")!, url) : url
    if (!["https:", "http:"].includes(target.protocol)) return source
    if (!base) { base = document.createElement("base"); document.head.prepend(base) }
    base.setAttribute("href", target.href)
    return "<!doctype html>" + document.documentElement.outerHTML
}
