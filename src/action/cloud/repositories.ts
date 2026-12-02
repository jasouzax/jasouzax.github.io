/* An explicit Worker selector keeps staging publication from discovering or mutating a production namespace. */
import { load_project_declarations } from "../../../shared/content/catalog.ts"
import { public_repository_catalog } from "../../../shared/content/repo/catalog.ts"
import { load_config } from "../../../shared/config.ts"
import { publish_repository_catalog, repository_namespace, type Repository_Publication } from "../../../shared/cloud/repositories.ts"

export async function publish_repository_sources(root: string, worker: string, options: { dry_run?: boolean, domain?: string, environment?: NodeJS.ProcessEnv, request?: typeof fetch } = {}): Promise<Repository_Publication> {
    if (!/^[a-zA-Z\d_-]{1,63}$/.test(worker)) throw Error("Select a valid repository Worker name")
    const domain = options.domain ?? new URL((await load_config(root)).base_url).hostname
    const catalog = await public_repository_catalog(load_project_declarations(root), domain)
    if (options.dry_run) return { written: 0, pruned: 0, changed: false }
    const environment = options.environment ?? process.env
    const credentials = { account: environment.CLOUDFLARE_ACCOUNT_ID ?? environment.TF_VAR_account_id ?? "", token: environment.CLOUDFLARE_API_TOKEN ?? "" }
    const namespace = await repository_namespace(worker, credentials, options.request)
    return publish_repository_catalog(catalog, namespace, credentials, options.request)
}
