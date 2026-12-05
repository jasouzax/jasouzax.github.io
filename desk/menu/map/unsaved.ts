/** Recovery records never reapply a layout to a provider. One key per save avoids cross-tab journal races. */
export type Unsaved_Map = { id: string, label: string, json: string, revision?: string }
const memory = new Map<string, Unsaved_Map>()
export function unsaved_maps(account: string, storage?: Storage) {
    const prefix = `jazu:map:unsaved:${account}:`
    try { storage ||= localStorage } catch { /* Retain edits in memory if browser storage is unavailable. */ }
    const read = (): Unsaved_Map[] => {
        const records = new Map<string, Unsaved_Map>()
        try { for (let i = 0; i < (storage?.length || 0); i++) {
            const key = storage!.key(i); if (!key?.startsWith(prefix)) continue
            try { const item = JSON.parse(storage!.getItem(key) || "null"); if (item && typeof item.id === "string" && typeof item.label === "string" && typeof item.json === "string") records.set(item.id, item) } catch { /* Ignore malformed recovery records, leaving their source untouched. */ }
        } } catch { /* Memory still supports retry/download. */ }
        for (const [key, item] of memory) if (key.startsWith(prefix)) records.set(item.id, item)
        return [...records.values()]
    }
    return { read, put(item: Unsaved_Map) {
        memory.set(prefix + item.id, item)
        try { storage?.setItem(prefix + item.id, JSON.stringify(item)) } catch { /* Keep the in-memory copy. */ }
    }, remove(id: string, json?: string, revision?: string) {
        const item = read().find(item => item.id === id)
        if (json !== undefined && item?.json !== json || revision !== undefined && item?.revision !== revision) return
        memory.delete(prefix + id)
        try { storage?.removeItem(prefix + id) } catch { /* A retained recovery copy is safer than dropping an edit. */ }
    } }
}
