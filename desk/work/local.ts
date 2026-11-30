/* Host-mode encryption keys stay in this browser. Atomic creation never replaces another tab's key. */
import { validate_vault, type Key_Vault, type Work_Vault } from "./drive.ts"

async function record(email: string, candidate?: Key_Vault): Promise<Key_Vault | null> {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("jazu_work_host", 1)
        request.onupgradeneeded = () => request.result.createObjectStore("vaults")
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
    try {
        return await new Promise((resolve, reject) => {
            const transaction = db.transaction("vaults", candidate ? "readwrite" : "readonly"), store = transaction.objectStore("vaults"), request = store.get(email)
            let result: Key_Vault | null = null
            request.onsuccess = () => {
                try {
                    if (request.result !== undefined) result = validate_vault(request.result)
                    else if (candidate) { result = validate_vault(candidate); store.add(result, email) }
                } catch (error) { transaction.abort(); reject(error) }
            }
            transaction.oncomplete = () => resolve(result)
            transaction.onerror = transaction.onabort = () => reject(transaction.error ?? new Error("Private browser key storage is unavailable"))
        })
    } finally { db.close() }
}

export async function open_local_vault(email: string): Promise<Work_Vault> {
    const vault: Work_Vault = {
        value: await record(email),
        async create(candidate) {
            const value = await record(email, validate_vault(candidate))
            if (!value) throw new Error("Private browser key could not be saved")
            vault.value = value
            return value
        },
    }
    return vault
}
