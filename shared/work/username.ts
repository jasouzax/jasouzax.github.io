/** Stable shell-safe account labels shared by browser and confidential server homes. */
export async function account_username(email: string): Promise<string> {
    const canonical = email.trim().toLowerCase()
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)))
    const suffix = [...digest.subarray(0, 5)].map(byte => byte.toString(16).padStart(2, "0")).join("")
    const local = canonical.split("@")[0].replace(/[^a-z0-9_-]/g, "_").slice(0, 32) || "account"
    return `${local}_${suffix}`
}
