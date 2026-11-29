/* Deployed public revision stamps prevent an older executable from rolling infrastructure back. */
import { execFileSync } from "node:child_process"
import { readdirSync, statSync, readFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import type { site_config } from "../../../shared/config.ts"

export type Deployment_Decision = { revision: number, deployed: number, apply: boolean, publish: boolean }
export function infra_revision(source: string): number {
    const manifest = JSON.parse(readFileSync(join(source, "package.json"), "utf8"))
    const packaged = manifest.jazu_build?.infra_revision
    if (Number.isSafeInteger(packaged) && packaged > 0) return packaged
    try {
        const revision = Number(execFileSync("git", ["log", "-1", "--format=%ct", "--", "cloud"], { cwd: source, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim())
        if (Number.isSafeInteger(revision) && revision > 0) return revision
    } catch {}
    throw new Error("Cannot determine the cloud revision; build the executable from a Git checkout")
}
export function content_modified(directory: string): number {
    if (!existsSync(directory)) return 0
    return Math.max(0, ...readdirSync(directory, { withFileTypes: true }).filter(entry => !entry.name.startsWith(".")).map(entry => {
        const path = join(directory, entry.name)
        if (entry.isSymbolicLink()) throw new Error("Published content cannot contain symlinks")
        return entry.isDirectory() ? content_modified(path) : statSync(path).mtimeMs
    }))
}
export function deployment_decision(revision: number, deployed: number, modified: number, published: number, force = false): Deployment_Decision {
    if (![revision, deployed, modified, published].every(value => Number.isFinite(value) && value >= 0)) throw new Error("Invalid deployment revision stamp")
    return { revision, deployed, apply: force || revision > deployed, publish: modified > published }
}
export async function deployed_stamps(config: site_config, env: NodeJS.ProcessEnv, request: typeof fetch = fetch): Promise<{ revision: number, published: number }> {
    const account = env.CLOUDFLARE_ACCOUNT_ID ?? env.TF_VAR_account_id
    const get = async (path: string): Promise<any> => {
        const response = await request(`https://api.cloudflare.com/client/v4/accounts/${account}/${path}`, { headers: { authorization: `Bearer ${env.CLOUDFLARE_API_TOKEN}` }, redirect: "error", signal: AbortSignal.timeout(15000) })
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`Cannot inspect deployed revision (${response.status}); no infrastructure was changed`)
        const body = await response.json() as any
        if (!body.success) throw new Error("Cannot inspect deployed revision; no infrastructure was changed")
        return body.result
    }
    const [worker, pages] = await Promise.all([get(`workers/scripts/${encodeURIComponent(config.deploy.worker_name)}/settings`), get(`pages/projects/${encodeURIComponent(config.deploy.pages_project)}`)])
    const stamp = worker?.bindings?.find((binding: any) => binding.name === "INFRA_REVISION")?.text
    const revision = stamp === undefined ? 0 : Number(stamp)
    const published = pages?.latest_deployment?.created_on ? Date.parse(pages.latest_deployment.created_on) : 0
    if (!Number.isSafeInteger(revision) || revision < 0 || !Number.isFinite(published)) throw new Error("Invalid deployed revision metadata; no infrastructure was changed")
    return { revision, published }
}
