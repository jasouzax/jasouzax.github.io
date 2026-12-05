/** Saved directory IDs are relative; runtime IDs use the current directory path. */
import { read_document, type Map_Document } from "./document.ts"
export function checked_document(value: unknown): Map_Document {
    const input = value as Map_Document
    if (!input || input.version !== 1 || !input.positions || typeof input.positions !== "object" || Array.isArray(input.positions) || !input.routes || typeof input.routes !== "object" || Array.isArray(input.routes) || !Array.isArray(input.decorations)) throw new Error("Invalid map layout; the existing file has been preserved")
    const document = read_document(input)
    if (Object.keys(document.positions).length !== Object.keys(input.positions).length || Object.keys(document.routes).length !== Object.keys(input.routes).length || document.decorations.length !== input.decorations.length) throw new Error("Unsupported map data; the existing file has been preserved")
    const retains = (source: any, parsed: any): boolean => source === undefined || (source && typeof source === "object" ? parsed && typeof parsed === "object" && Object.keys(source).every(key => retains(source[key], parsed[key])) && (!Array.isArray(source) || source.length === parsed.length) : Object.is(source, parsed))
    if (!retains(input, document)) throw new Error("Unsupported map fields; the existing file has been preserved")
    return document
}
export function directory_document(value: unknown, path: string, relative = false): Map_Document {
    const document = checked_document(value)
    const id = (key: string) => {
        if (!key.startsWith("file:")) return key
        const source = key.slice(5), prefix = (path === "/" ? "" : path.replace(/\/$/, "")) + "/"
        const name = source.startsWith("./") ? source.slice(2) : relative && source.startsWith(prefix) ? source.slice(prefix.length) : ""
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
