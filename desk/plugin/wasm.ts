import type { plugin_info } from "../../shared/content/plugin.ts"
const modules = new Map<string, Promise<WebAssembly.Module>>()
export function load_plugin_wasm(plugin: plugin_info): Promise<WebAssembly.Module> {
    if (!plugin.wasm || !plugin.sha256) return Promise.reject(new Error("Plugin has no WASM integrity declaration"))
    const key = plugin.wasm + plugin.sha256
    if (!modules.has(key)) modules.set(key, (async () => {
        const response = await fetch(plugin.wasm!)
        if (!response.ok) throw new Error(`WASM: ${response.status}`)
        const bytes = await response.arrayBuffer()
        const digest = await crypto.subtle.digest("SHA-256", bytes)
        const hash = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("")
        if (hash !== plugin.sha256!.toLowerCase()) throw new Error("Plugin WASM integrity mismatch")
        return WebAssembly.compile(bytes)
    })().catch(error => { modules.delete(key); throw error }))
    return modules.get(key)!
}
