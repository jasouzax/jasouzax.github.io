/* Catalog revisions survive restarts. Reconciliation retries only a failed mutation, never polls an idle registry. */
import { existsSync, readFileSync, writeFileSync, renameSync, rmSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { randomUUID } from "node:crypto"
import { sign_origin } from "../../../shared/sign.ts"

class Registration_Error extends Error { fatal = true }
export class Api_Registration {
    private directory: string
    private node: string
    private origin: () => string
    private secret: string
    private request: typeof fetch
    private report: (message: string) => void
    private queue: Promise<unknown> = Promise.resolve()
    private timer?: ReturnType<typeof setTimeout>
    private controller = new AbortController()
    private reject_failure!: (error: Error) => void
    readonly failure: Promise<never>
    constructor(directory: string, node: string, origin: () => string, secret: string, request: typeof fetch = fetch, report: (message: string) => void = message => console.error(`[api] ${message}`)) {
        this.directory = directory; this.node = node; this.origin = origin; this.secret = secret; this.request = request; this.report = report
        this.failure = new Promise<never>((_resolve, reject) => { this.reject_failure = reject })
        void this.failure.catch(() => {})
    }
    publish(ids: string[]): Promise<void> {
        clearTimeout(this.timer)
        const operation = this.queue.then(() => this.send([...new Set(ids)].sort()))
        this.queue = operation.catch(() => {})
        return operation
    }
    restore(ids: string[]): Promise<void> {
        // An unused API role has no catalog to reconcile until its first deployment.
        if (!ids.length && !existsSync(join(this.directory, "registry-revision.json"))) return Promise.resolve()
        return this.publish(ids)
    }
    private async send(ids: string[]): Promise<void> {
        if (this.controller.signal.aborted) throw Error("API registry is closed")
        const origin = new URL(this.origin())
        if (origin.origin !== this.origin() || origin.username || origin.password || origin.protocol !== "https:" && !["127.0.0.1", "localhost", "[::1]"].includes(origin.hostname)) throw new Registration_Error("Configure the node's website origin before registering APIs")
        mkdirSync(this.directory, { recursive: true, mode: 0o700 })
        const file = join(this.directory, "registry-revision.json")
        const previous = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { node: this.node, revision: 0 }
        if (previous.node !== this.node || !Number.isSafeInteger(previous.revision) || previous.revision < 0 || previous.revision >= Number.MAX_SAFE_INTEGER) throw new Registration_Error("Restore the node's valid API registry revision file")
        const revision = previous.revision + 1, temp = `${file}.${randomUUID()}.tmp`
        try { writeFileSync(temp, JSON.stringify({ node: this.node, revision }), { mode: 0o600, flag: "wx" }); renameSync(temp, file) }
        finally { rmSync(temp, { force: true }) }
        const target = new URL("/api/_/api-registry", origin), body = JSON.stringify({ node: this.node, revision, ids })
        for (let attempt = 0; attempt < 2; attempt++) {
            try {
                const unsigned = new Request(target, { method: "POST", body }), headers = await sign_origin(unsigned, this.secret, "api-register")
                headers.set("content-type", "application/json")
                const response = await this.request(new Request(unsigned, { headers, redirect: "error", signal: AbortSignal.any([this.controller.signal, AbortSignal.timeout(3000)]) }))
                const result = await response.json() as { registered?: boolean, error?: { message?: string } }
                if (response.ok && result.registered === true) return
                if (response.status >= 400 && response.status < 500) throw new Registration_Error(typeof result.error?.message === "string" && result.error.message.length <= 255 && !/[\x00-\x1f]/.test(result.error.message) ? result.error.message : "API registration was rejected")
                throw Error("API registry unavailable")
            } catch (error) {
                if (error instanceof Registration_Error || this.controller.signal.aborted) throw error
                if (attempt) throw Error("API registry unavailable; existing API releases were retained")
                await new Promise(resolve => setTimeout(resolve, 250))
            }
        }
    }
    reconcile(ids: string[]): void {
        clearTimeout(this.timer)
        let delay = 1000
        const retry = () => {
            if (this.controller.signal.aborted) return
            this.timer = setTimeout(() => {
                void this.publish(ids).catch(error => {
                    if (this.controller.signal.aborted) return
                    if (error instanceof Registration_Error) { this.report(error.message); this.reject_failure(error); return }
                    delay = Math.min(30000, delay * 2); retry()
                })
            }, delay)
            this.timer.unref()
        }
        retry()
    }
    close(): void { clearTimeout(this.timer); this.controller.abort() }
}
