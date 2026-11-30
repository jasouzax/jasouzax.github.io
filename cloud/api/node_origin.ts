/* Only deployment-authored origins may receive an owner's signed administration commands. */
import { node_id } from "../../shared/protocol/nodes.ts"
export function node_origin(env: { PERSONAL_ORIGIN?: string, NODE_ORIGINS?: string }, id?: string | null): string | undefined {
    if (!id) return env.PERSONAL_ORIGIN
    if (!node_id(id)) throw new Error("Invalid node selection")
    const origins = JSON.parse(env.NODE_ORIGINS || "{}")
    if (!origins || typeof origins !== "object" || Array.isArray(origins)) throw new Error("Invalid node origin configuration")
    const value = Object.hasOwn(origins, id) ? origins[id] : id === "personal" ? env.PERSONAL_ORIGIN : undefined
    if (value === undefined) return
    if (typeof value !== "string") throw new Error("Invalid node origin")
    const url = new URL(value)
    if (url.origin !== value || url.username || url.password || url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) throw new Error("Invalid node origin")
    return url.origin
}
