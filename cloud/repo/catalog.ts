/* Runtime repository routing reads deployed public metadata, never authored files or private server configuration. */
import { valid_subdomain_id } from "../../shared/content/ids.ts"
import { read_public_repository, type Public_Repository } from "../../shared/content/repo/catalog.ts"
export type Repository_Metadata_Env = { DOMAIN: string, REPOSITORIES?: { get(key: string): Promise<string | null> } }
export async function repository_catalog_entry(env: Repository_Metadata_Env, id: string): Promise<Public_Repository | null> {
    if (!valid_subdomain_id(id) || !env.REPOSITORIES) return null
    let text: string | null
    try { text = await env.REPOSITORIES.get(`repo:${id}`) }
    catch { throw Error("Public repository metadata is unavailable") }
    if (text === null || typeof text !== "string" || text.length > 1024 * 1024) return null
    let value: unknown
    try { value = JSON.parse(text) } catch { return null }
    return read_public_repository(value, env.DOMAIN)
}
