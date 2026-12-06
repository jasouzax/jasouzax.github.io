import { get_auth } from "../../work/sign.ts"

export async function repository_bytes(url: URL, signal: AbortSignal, limit: number): Promise<Uint8Array> {
    const local = (await get_auth().catch(() => null))?.host_login && url.hostname.startsWith("repo.")
    const target = local ? new URL(`/api/_/repo${url.pathname}${url.search}`, location.origin) : url
    const response = await fetch(target, { credentials: local ? "same-origin" : "omit", cache: "no-store", signal })
    if (!response.ok) throw new Error(`Repository read: ${response.status}`)
    if (Number(response.headers.get("content-length")) > limit) { void response.body?.cancel().catch(() => {}); throw new Error("Repository response is too large") }
    if (!response.body) throw new Error("Repository response is empty")
    const reader = response.body.getReader(), chunks: Uint8Array[] = []
    let total = 0
    try {
        while (true) {
            const chunk = await reader.read()
            if (chunk.done) break
            total += chunk.value.byteLength
            if (total > limit) { await reader.cancel(); throw new Error("Repository response is too large") }
            chunks.push(chunk.value)
        }
        const bytes = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
        return bytes
    } finally { reader.releaseLock() }
}

export async function repository_json(url: URL, signal: AbortSignal): Promise<unknown> {
    return JSON.parse(new TextDecoder().decode(await repository_bytes(url, signal, 2 * 1024 * 1024)))
}
