/* SRI modulepreload verifies bytes in the browser's module map before import executes them. */
import type { plugin_module } from "./loader.ts"

const modules = new Map<string, Promise<plugin_module>>()
export function load_script(reference: string, digest: string | undefined): Promise<plugin_module> {
    if (!digest || !/^[a-f0-9]{64}$/.test(digest)) return Promise.reject(new Error("Plugin script has no SHA-256 integrity declaration"))
    const url = new URL(reference, location.href)
    if (url.origin !== location.origin || url.pathname !== `/assets/plugins/${digest}.js` || url.search || url.hash || url.username || url.password) return Promise.reject(new Error("Plugin script must use its immutable same-origin asset URL"))
    const key = url.href
    if (!modules.has(key)) modules.set(key, (async () => {
        const link = document.createElement("link")
        if (!link.relList.supports("modulepreload")) throw new Error("Verified plugin scripts require modulepreload support")
        link.rel = "modulepreload"; link.href = key; link.crossOrigin = "anonymous"
        link.integrity = "sha256-" + btoa(String.fromCharCode(...digest.match(/../g)!.map(byte => parseInt(byte, 16))))
        try {
            await new Promise<void>((resolve, reject) => {
                const timer = setTimeout(() => { link.onload = link.onerror = null; reject(new Error("Plugin script verification timed out")) }, 15000)
                link.onload = () => { clearTimeout(timer); resolve() }
                link.onerror = () => { clearTimeout(timer); reject(new Error("Plugin script integrity verification failed")) }
                document.head.append(link)
            })
            return await import(key) as plugin_module
        } finally { link.onload = link.onerror = null; link.remove() }
    })().catch(error => { modules.delete(key); throw error }))
    return modules.get(key)!
}
