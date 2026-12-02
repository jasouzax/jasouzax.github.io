/* Node role vocabulary is independent of its implementations, so help never loads server or Electron runtimes. */
export type Role_Def = { name: string, letter: string, kind: "overlay" | "exclusive", env: readonly string[] }
const identity = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_ADMIN_SUB", "OWNER_CLAIM_HASH", "AUTH_JWT_SECRET", "WORK_FALLBACK_KEY", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]
export const roles: Role_Def[] = [
    { name: "repo", letter: "r", kind: "overlay", env: [] },
    { name: "people", letter: "e", kind: "exclusive", env: [] },
    { name: "api", letter: "a", kind: "overlay", env: [] },
    { name: "pipeline", letter: "p", kind: "overlay", env: [...identity, "CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID", "JAZU_ASSETS_BUCKET"] },
    { name: "browser", letter: "b", kind: "overlay", env: identity },
]
export function role_environment(names: readonly string[]): string[] {
    const selected = names.map(name => { const role = roles.find(role => role.name === name); if (!role) throw new Error(`Unknown node role ${name}`); return role })
    return [...new Set(["ORIGIN_HMAC_SECRET", "SERVER_AGENT_SECRET", "JAZU_ORIGIN", ...selected.flatMap(role => role.env)])]
}
