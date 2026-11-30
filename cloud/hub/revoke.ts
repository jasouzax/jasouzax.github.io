/* Session invalidation also closes authenticated native file/terminal sockets. */
import type { Work_Env } from "../api/work.ts"

export async function revoke_server_session(env: Work_Env, subject: string, session?: string): Promise<void> {
    if (!env.SERVER_HUB) return
    const hub = env.SERVER_HUB.get(env.SERVER_HUB.idFromName("main"))
    const response = await hub.fetch(new Request("https://server.internal/revoke-owner", { method: "POST", headers: { "x-jazu-role": "worker", "content-type": "application/json" }, body: JSON.stringify(session ? { session } : { subject }) }))
    if (!response.ok) throw new Error("Server session revocation unavailable")
}
