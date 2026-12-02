/* Staging-only release verification. Rollback rehearsal always attempts to restore the original release. */
import { pathToFileURL } from "node:url"

type Deployment = { id: string, url: string, environment: string, created_on: string, latest_stage?: { status?: string }, deployment_trigger?: { metadata?: { branch?: string, commit_hash?: string } } }
type Project = { name: string, subdomain: string, production_branch: string, canonical_deployment: Deployment, latest_deployment?: Deployment }
type Inputs = { account: string, token: string, commit: string, rollback?: boolean, request?: typeof fetch, pause?: () => Promise<void> }
const project_name = "jazu-staging", hostname = "staging.jasouza.com", worker = "jazu_staging_router"
const hash_pattern = /^[a-f\d]{40,64}$/
const deployment_id = /^[a-f\d-]{16,64}$/

export async function verify_staging_release(inputs: Inputs): Promise<{ commit: string, html_sha256: string, rollback_commit?: string, restored?: boolean }> {
    if (!/^[a-f\d]{32}$/i.test(inputs.account) || !inputs.token || /[\r\n\0]/.test(inputs.token) || !hash_pattern.test(inputs.commit)) throw Error("Select valid staging account credentials and an exact release commit")
    const request = inputs.request ?? fetch, pause = inputs.pause ?? (() => new Promise<void>(resolve => setTimeout(resolve, 1000)))
    const base = `https://api.cloudflare.com/client/v4/accounts/${inputs.account}`
    const api = async <T>(path: string, method = "GET"): Promise<T> => {
        let response: Response
        try { response = await request(`${base}/${path}`, { method, headers: { authorization: `Bearer ${inputs.token}` }, redirect: "error", signal: AbortSignal.timeout(20000) }) }
        catch { throw Error("Cannot reach the staging deployment API") }
        let value: { success?: boolean, result?: T }
        try { value = await response.json() } catch { throw Error("Invalid staging deployment API response") }
        if (!response.ok || value.success !== true || !value.result) throw Error(`Staging deployment API failed (${response.status})`)
        return value.result
    }
    const project_path = `pages/projects/${project_name}`
    const project = () => api<Project>(project_path)
    const successful = (deployment: Deployment) => deployment && deployment_id.test(deployment.id) && deployment.environment === "production" && deployment.latest_stage?.status === "success" && deployment.deployment_trigger?.metadata?.branch === "staging" && hash_pattern.test(deployment.deployment_trigger.metadata.commit_hash ?? "")
    const initial = await project(), current = initial.canonical_deployment
    if (initial.name !== project_name || initial.production_branch !== "staging" || !/^[a-z\d-]+\.pages\.dev$/.test(initial.subdomain) || !successful(current) || current.deployment_trigger?.metadata?.commit_hash !== inputs.commit) throw Error("The canonical staging release does not match the expected successful commit")
    if (initial.latest_deployment?.environment === "production" && initial.latest_deployment.id !== current.id) throw Error("A different staging deployment is pending; retry after it finishes")
    const settings = await api<{ bindings: { name: string, text?: string }[] }>(`workers/scripts/${worker}/settings`)
    if (!Array.isArray(settings.bindings) || settings.bindings.find(binding => binding.name === "DOMAIN")?.text !== hostname || settings.bindings.find(binding => binding.name === "PAGES_ORIGIN")?.text !== `https://${initial.subdomain}`) throw Error("The staging Worker is not bound to the isolated staging Pages project")
    const preview = (deployment: Deployment) => {
        let url: URL
        try { url = new URL(deployment.url) } catch { throw Error("Invalid staging deployment URL") }
        if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash || url.pathname !== "/" || !url.hostname.endsWith(`.${initial.subdomain}`) || !/^[a-z\d-]+$/.test(url.hostname.slice(0, -(initial.subdomain.length + 1)))) throw Error("The deployment preview is outside the staging project")
        return url.href
    }
    const html_hash = async (url: string) => {
        let response: Response
        try { response = await request(url, { headers: { "cache-control": "no-cache" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) }) }
        catch { throw Error("Cannot reach the staging release over HTTPS") }
        if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) { void response.body?.cancel(); throw Error("Staging did not serve a successful HTML document") }
        const bytes = await response.arrayBuffer()
        return Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex")
    }
    const current_hash = await html_hash(preview(current))
    const verify_live = async (id: string, expected_hash: string) => {
        for (let attempt = 0; attempt < 30; attempt++) {
            const active = await project()
            if (active.canonical_deployment?.id !== id && ![current.id, previous?.id].includes(active.canonical_deployment?.id)) throw Error("Another staging release became canonical; it was left untouched")
            if (active.canonical_deployment?.id === id) {
                const hashes = await Promise.all([html_hash(`https://${hostname}/`), html_hash(`https://${initial.subdomain}/`)])
                if (hashes.every(hash => hash === expected_hash)) return
            }
            await pause()
        }
        throw Error("Staging canonical deployment or public HTML did not converge")
    }
    let previous: Deployment | undefined
    await verify_live(current.id, current_hash)
    if (!inputs.rollback) return { commit: inputs.commit, html_sha256: current_hash }
    const deployments = await api<Deployment[]>(`${project_path}/deployments?env=production&per_page=20`)
    previous = deployments.find(deployment => successful(deployment) && deployment.id !== current.id && deployment.deployment_trigger?.metadata?.commit_hash !== inputs.commit && Number.isFinite(Date.parse(deployment.created_on)) && Date.parse(deployment.created_on) <= Date.parse(current.created_on))
    if (!previous) throw Error("A previous successful staging deployment is required for rollback rehearsal")
    const previous_hash = await html_hash(preview(previous))
    const unchanged = await project()
    if (unchanged.canonical_deployment?.id !== current.id || unchanged.latest_deployment?.environment === "production" && unchanged.latest_deployment.id !== current.id) throw Error("The staging release changed before rollback; no rollback ran")
    try {
        await api(`${project_path}/deployments/${previous.id}/rollback`, "POST")
        await verify_live(previous.id, previous_hash)
    } finally {
        const active = await project()
        if (![current.id, previous.id].includes(active.canonical_deployment?.id)) throw Error("Another staging release became canonical; it was left untouched")
        if (active.canonical_deployment.id !== current.id) await api(`${project_path}/deployments/${current.id}/rollback`, "POST")
        await verify_live(current.id, current_hash)
    }
    return { commit: inputs.commit, html_sha256: current_hash, rollback_commit: previous.deployment_trigger!.metadata!.commit_hash!, restored: true }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const result = await verify_staging_release({ account: process.env.CLOUDFLARE_ACCOUNT_ID ?? "", token: process.env.CLOUDFLARE_API_TOKEN ?? "", commit: process.argv[2] ?? "", rollback: process.argv.includes("--rollback") })
        console.log(JSON.stringify(result))
    } catch (error) { console.error(error instanceof Error ? error.message : "Staging verification failed"); process.exitCode = 1 }
}
