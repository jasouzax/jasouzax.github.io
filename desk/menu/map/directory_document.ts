/** Saved directory IDs are relative; runtime IDs use the current directory path. */
import { read_document, type Map_Document } from "./document.ts"
export function checked_document(value: unknown): Map_Document {
    const input = value as Map_Document
    if (!input || input.version !== 1 || !input.positions || typeof input.positions !== "object" || Array.isArray(input.positions) || !input.routes || typeof input.routes !== "object" || Array.isArray(input.routes) || !Array.isArray(input.decorations)) throw new Error("Invalid map layout; the existing file has been preserved")
    // Renderer-unused metadata must survive validation and later explicit saves.
    // Keep known fields under the bounded reader's validation, including optional view.
    const metadata = Object.fromEntries(Object.entries(input).filter(([key]) => !["version", "positions", "routes", "decorations", "view"].includes(key)))
    const document: Map_Document = { ...metadata, ...read_document(input) }
    if (Object.keys(document.positions).length !== Object.keys(input.positions).length || Object.keys(document.routes).length !== Object.keys(input.routes).length || document.decorations.length !== input.decorations.length) throw new Error("Unsupported map data; the existing file has been preserved")
    const changed_field = (source: any, parsed: any, path: string): string | undefined => {
        if (source === undefined) return
        if (source && typeof source === "object") {
            if (!parsed || typeof parsed !== "object" || Array.isArray(source) && source.length !== parsed.length) return path
            for (const key of Object.keys(source)) { const changed = changed_field(source[key], parsed[key], path ? `${path}.${key}` : key); if (changed) return changed }
        } else if (!Object.is(source, parsed)) return path
    }
    const changed = changed_field(input, document, "")
    if (changed) throw new Error(`Unsupported map field "${changed}"; the existing file has been preserved`)
    return document
}
export function directory_document(value: unknown, path: string, relative = false): Map_Document {
    const document = checked_document(value)
    const id = (key: string) => {
        if (!key.startsWith("file:")) return key
        const source = key.slice(5), prefix = (path === "/" ? "" : path.replace(/\/$/, "")) + "/"
        const name = source.startsWith("./") ? source.slice(2) : source.startsWith(prefix) ? source.slice(prefix.length) : ""
        if (!name || name.includes("/") || name === "." || name === "..") throw new Error("Ambiguous map node path; the existing file has been preserved")
        return relative ? `file:./${name}` : `file:${path === "/" ? "" : path.replace(/\/$/, "")}/${name}`
    }
    const ids = new Map<string, string>()
    const positions: Map_Document["positions"] = Object.create(null)
    for (const [key, placement] of Object.entries(document.positions)) {
        const next = id(key)
        if (positions[next]) throw new Error("Conflicting map node paths; the existing file has been preserved")
        positions[next] = placement; ids.set(key, next)
    }
    document.positions = positions
    const routes: Map_Document["routes"] = Object.create(null)
    for (const [key, points] of Object.entries(document.routes)) {
        const link = key.startsWith("link:"), route = link ? key.slice(5) : key
        const sources = [...ids.keys()].filter(from => route.startsWith(from + "→") && ids.has(route.slice(from.length + 1)))
        if (sources.length !== 1) throw new Error("Ambiguous map route; the existing file has been preserved")
        const from = sources[0], to = route.slice(from.length + 1), next = (link ? "link:" : "") + ids.get(from) + "→" + ids.get(to)
        if (routes[next]) throw new Error("Conflicting map routes; the existing file has been preserved")
        routes[next] = points
    }
    document.routes = routes
    return document
}
