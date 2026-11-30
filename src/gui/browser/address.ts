/* Only normal web navigation enters local browser windows; native desktop privileges never follow it. */
export function browser_address(value: string, blank = false): string {
    const raw = value.trim()
    if (blank && (!raw || raw === "about:blank")) return "about:blank"
    if (!raw || /[\x00-\x1f]/.test(raw)) throw new Error("Enter an HTTP or HTTPS address")
    const address = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : /^(?:localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(raw) ? `http://${raw}` : `https://${raw}`
    let url: URL
    try { url = new URL(address) } catch { throw new Error("Enter an HTTP or HTTPS address") }
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname || /^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^[a-zA-Z0-9.-]+:\d+(?:\/|$)/.test(raw)) throw new Error("Enter an HTTP or HTTPS address without embedded credentials")
    return url.href
}
