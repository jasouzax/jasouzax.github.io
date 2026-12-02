/* Only the digest is persisted/deployed; the one-time plaintext code is returned to the terminal after success. */
import { randomBytes, createHash } from "node:crypto"
import { appendFileSync, closeSync, existsSync, openSync, unlinkSync } from "node:fs"
export function owner_bootstrap(env: NodeJS.ProcessEnv,existing=false): { code?: string, hash?: string } {
    if(existing)return {}
    if (env.GOOGLE_ADMIN_SUB || env.TF_VAR_google_admin_sub || env.OWNER_CLAIM_HASH || env.TF_VAR_owner_claim_hash) return {}
    const code = randomBytes(32).toString("base64url"), hash = createHash("sha256").update(code).digest("hex")
    env.OWNER_CLAIM_HASH = hash
    return { code, hash }
}
export function persist_owner_reset(file: string | undefined, subject: string | undefined): void {
    if (!file || !existsSync(file)) throw new Error("Owner reset requires an existing private environment file on this machine")
    if (!subject || subject.length > 255 || /[\s@\0]/.test(subject)) throw new Error("Owner reset requires an immutable Google subject, never an email")
    const lock = `${file}.generated.lock`, descriptor = openSync(lock, "wx", 0o600)
    try { appendFileSync(file, `\n# Explicit CLI owner reset\nGOOGLE_ADMIN_SUB=${JSON.stringify(subject)}\n`, { mode: 0o600 }) }
    finally { closeSync(descriptor); unlinkSync(lock) }
}
