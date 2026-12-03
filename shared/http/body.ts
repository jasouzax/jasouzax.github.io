/* Byte-bounded request decoding, shared by small authenticated edge and node messages. */
export async function limited_text(request: Request, limit: number): Promise<string> {
    if (Number(request.headers.get("content-length") ?? 0) > limit) throw new RangeError("Request body is too large")
    const reader = request.body?.getReader()
    if (!reader) return ""
    const decoder = new TextDecoder(), parts: string[] = []
    let bytes = 0
    for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        bytes += value.byteLength
        if (bytes > limit) { await reader.cancel().catch(() => {}); throw new RangeError("Request body is too large") }
        parts.push(decoder.decode(value, { stream: true }))
    }
    parts.push(decoder.decode())
    return parts.join("")
}
