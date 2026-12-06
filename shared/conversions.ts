/** Shared executable-format contract; implementations belong to the desk runtime. */
export type Conversion_Edge = { id: string, from: string, to: string, extension: string }
export type Conversion_Field = { key: string, label: string, value: string, type?: "number" | "text", min?: string, max?: string, step?: string }
export const normalize_mime = (mime: string): string => mime.split(";", 1)[0].trim().toLowerCase()
function accepts(pattern: string, mime: string): boolean {
    if (!pattern.includes("*")) return pattern === mime
    return new RegExp("^" + pattern.split("*").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*") + "$").test(mime)
}
export function conversion_route<T extends Conversion_Edge>(edges: readonly T[], from: string, to: string): T[] | null {
    from = normalize_mime(from); to = normalize_mime(to)
    const direct = edges.find(edge => accepts(edge.from, from) && edge.to === to)
    if (direct) return [direct]
    if (from === to) return []
    const queue: { mime: string, path: T[] }[] = [{ mime: from, path: [] }], seen = new Set([from])
    for (let i = 0; i < queue.length; i++) for (const edge of edges) {
        if (!accepts(edge.from, queue[i].mime) || seen.has(edge.to)) continue
        const path = [...queue[i].path, edge]
        if (edge.to === to) return path
        seen.add(edge.to); queue.push({ mime: edge.to, path })
    }
    return null
}
export const image_sources = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/bmp", "image/avif", "image/svg+xml", "image/x-icon"]
export const image_routes: Conversion_Edge[] = image_sources.flatMap(from => ["image/png", "image/jpeg", "image/webp"].map(to => ({
    id: `image-${to.split("/")[1]}`, from, to, extension: to === "image/jpeg" ? "jpg" : to.split("/")[1],
})))
export const image_pdf_routes: Conversion_Edge[] = image_sources.map(from => ({ id: "image-pdf", from, to: "application/pdf", extension: "pdf" }))
export const table_formats = [["text/csv", ",", "csv"], ["text/tab-separated-values", "\t", "tsv"]] as const
export const table_routes: Conversion_Edge[] = table_formats.flatMap(([mime, , extension]) => [
    { id: `${extension}-json`, from: mime, to: "application/json", extension: "json" },
    { id: `json-${extension}`, from: "application/json", to: mime, extension },
])
export const pdf_route: Conversion_Edge = { id: "pdf-pages", from: "application/pdf", to: "application/pdf", extension: "pdf" }
export const media_formats = [
    ["mp4", "video/mp4"], ["webm", "video/webm"], ["mov", "video/quicktime"], ["mkv", "video/x-matroska"],
    ["mp3", "audio/mpeg"], ["wav", "audio/wav"], ["ogg", "audio/ogg"], ["flac", "audio/flac"], ["m4a", "audio/mp4"], ["gif", "image/gif"],
] as const
export const media_routes: Conversion_Edge[] = media_formats.flatMap(([source, from]) => media_formats.filter(([target]) => {
    const audio = ["mp3", "wav", "ogg", "flac", "m4a"]
    return audio.includes(source) ? audio.includes(target) : source === "gif" ? !audio.includes(target) : true
}).map(([extension, to]) => ({ id: `ffmpeg-${source}-${extension}`, from, to, extension })))
export const conversion_catalog: Conversion_Edge[] = [...table_routes, pdf_route, ...media_routes, ...image_routes, ...image_pdf_routes]
