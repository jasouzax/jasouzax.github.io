/* Minimal-dependency Actions client: signal the configured branch, then wait for that exact durable run. */
import { readFileSync, appendFileSync } from "node:fs"
import { execFileSync } from "node:child_process"
import { pathToFileURL } from "node:url"
import { sign_origin } from "../../../shared/sign.ts"
import { pipeline_signal, type Pipeline_Signal } from "../../../shared/protocol/pipeline.ts"

type Fetcher = (request: Request) => Promise<Response>
type Result = { status: "passed" | "superseded", commit: string, deployed?: boolean }
export async function trigger_pipeline(options: { origin: string, secret: string, signal: Pipeline_Signal, request?: Fetcher, now?: () => number, pause?: () => Promise<void>, timeout_ms?: number }): Promise<Result> {
    const signal = pipeline_signal(options.signal), origin = new URL(options.origin)
    if (!signal || options.secret.length < 32 || origin.protocol !== "https:" || origin.username || origin.password || origin.port || origin.pathname !== "/" || origin.search || origin.hash) throw Error("Select a valid HTTPS pipeline origin, branch and dispatch key")
    const request = options.request ?? fetch, now = options.now ?? Date.now, pause = options.pause ?? (() => new Promise<void>(resolve => setTimeout(resolve, 5000)))
    const deadline = now() + Math.min(900000, Math.max(1000, options.timeout_ms ?? 900000))
    let accepted: { commit: string, branch: string } | undefined
    for (let attempt = 0; attempt < 3; attempt++) {
        const unsigned = new Request(new URL("/api/_/pipeline/sync", origin), { method: "POST", body: JSON.stringify(signal) })
        const headers = await sign_origin(unsigned, options.secret, "github-actions", now()); headers.set("content-type", "application/json")
        let response: Response
        try { response = await request(new Request(unsigned, { headers, credentials: "omit", redirect: "error", signal: AbortSignal.timeout(70000) })) }
        catch { if (attempt < 2) { await pause(); continue }; throw Error("Cannot reach the branch pipeline dispatcher") }
        if (response.status >= 500 && attempt < 2) { void response.body?.cancel(); await pause(); continue }
        if (response.status !== 202) { void response.body?.cancel(); throw Error(`Pipeline dispatch failed (${response.status})`) }
        try { accepted = (await response.json() as { data?: typeof accepted }).data } catch { /* Validate below. */ }
        if (!accepted || !/^[a-f\d]{40,64}$/.test(accepted.commit) || accepted.branch !== signal.branch) throw Error("Invalid pipeline dispatch acknowledgement")
        break
    }
    if (!accepted) throw Error("The branch pipeline did not acknowledge this signal")
    if (accepted.commit !== signal.commit) return { status: "superseded", commit: accepted.commit }
    const status_url = new URL(`/api/_/pipeline/runs?project=${signal.project}&branch=${signal.branch}`, origin)
    while (now() < deadline) {
        let response: Response | undefined
        const status = new Request(status_url), headers = await sign_origin(status, options.secret, "github-actions", now())
        try { response = await request(new Request(status, { headers, credentials: "omit", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) })) } catch { /* Node restarts can briefly interrupt status. */ }
        if (response?.ok) {
            let result: { runs?: { commit: string, ref: string, state: string, deployed?: boolean }[] } | undefined
            try { result = await response.json() } catch { /* Retry bounded, temporarily unavailable status. */ }
            if (Array.isArray(result?.runs)) {
                const run = result.runs.find(run => run.commit === signal.commit && run.ref === `refs/heads/${signal.branch}`)
                if (run?.state === "passed") return { status: "passed", commit: signal.commit, deployed: run.deployed }
                if (run?.state === "failed") throw Error("The node pipeline failed for this commit")
            }
        } else void response?.body?.cancel()
        await pause()
    }
    throw Error("Timed out waiting for this commit's node pipeline")
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    try {
        const signal = pipeline_signal({ project: process.env.JAZU_PIPELINE_PROJECT ?? "jazu", repository: process.env.GITHUB_REPOSITORY, branch: process.env.GITHUB_REF_NAME, commit: process.env.GITHUB_SHA })
        if (!signal) throw Error("Run branch dispatch with an exact GitHub master/staging push context")
        const config = JSON.parse(readFileSync("config.json", "utf8")), base = new URL(config.base_url)
        const origin = `${base.protocol}//${signal.branch === "staging" ? "staging." : ""}${base.host}`
        let tip: string
        try { tip = execFileSync("git", ["ls-remote", `https://github.com/${signal.repository}.git`, `refs/heads/${signal.branch}`], { encoding: "utf8", timeout: 30000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never" } }).trim().split(/\s+/)[0] }
        catch { throw Error("Cannot verify the current GitHub branch tip") }
        const result = tip !== signal.commit ? { status: "superseded", commit: tip } : await trigger_pipeline({ origin, signal, secret: process.env.JAZU_PIPELINE_SECRET ?? "" })
        console.log(JSON.stringify(result))
        if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `url=${origin}\n`)
    } catch (error) { console.error(error instanceof Error ? error.message : "Pipeline dispatch failed"); process.exitCode = 1 }
}
