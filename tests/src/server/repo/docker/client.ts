/** Opt-in real Docker client proof. Uses a unique tiny image, isolated credentials and a temporary loopback registry. */
import { createServer } from "node:http"
import { execFile } from "node:child_process"
import { once } from "node:events"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname, resolve, basename } from "node:path"
import { Readable } from "node:stream"
import assert from "node:assert/strict"
import { registry_response } from "../../../../../src/server/repo/docker/index.ts"
import { make_throttle } from "../../../../../src/server/repo/git/http.ts"
import { hash_token, load_server_config, repository_path } from "../../../../../src/server/config/repositories.ts"

export async function validate_docker_client(): Promise<{ pushed: boolean, inspected: boolean }> {
    const root = mkdtempSync(join(tmpdir(), "jazu-oci-client-")), profile = join(root, "docker-client"), file = join(root, "server.json")
    mkdirSync(profile)
    writeFileSync(file, JSON.stringify({ repos_dir: "repos", state_dir: "state", site: { project: "demo", branch: "staging", dir: "site" }, projects: { demo: { visibility: "private", active: true } }, collaborators: { owner: { role: "owner", token_hash: hash_token("synthetic-client-token") } } }))
    const config = load_server_config(file), bare = repository_path(config, "demo"), throttle = make_throttle(100)
    mkdirSync(bare, { recursive: true }); writeFileSync(join(bare, "HEAD"), "ref: refs/heads/staging\n")
    const trace: string[] = []
    const server = createServer(async (incoming, outgoing) => {
        try {
            const body = ["GET", "HEAD"].includes(incoming.method!) ? undefined : Readable.toWeb(incoming)
            const request = new Request(`http://${incoming.headers.host}${incoming.url}`, { method: incoming.method, headers: incoming.headers as HeadersInit, ...(body ? { body, duplex: "half" } : {}) } as RequestInit)
            const result = await registry_response(request, config, throttle)
            trace.push(`${request.method} ${new URL(request.url).pathname} ${result.status} ${(request.headers.get("authorization") ?? "none").split(" ")[0]} ${new URL(request.url).searchParams.getAll("scope").join(" ")}`)
            outgoing.writeHead(result.status, Object.fromEntries(result.headers))
            if (!result.body) outgoing.end()
            else { const stream = Readable.fromWeb(result.body as any); stream.on("error", () => outgoing.destroy()); outgoing.on("close", () => stream.destroy()); stream.pipe(outgoing) }
        } catch { outgoing.writeHead(500); outgoing.end() }
    }).listen(0, "127.0.0.1")
    await once(server, "listening")
    const address = `127.0.0.1:${(server.address() as any).port}`, tag = `${address}/demo:probe-${basename(root).slice(-6).toLowerCase()}`
    const run = (args: string[], input?: string | Buffer) => new Promise<string>((resolve, reject) => {
        const child = execFile("docker", ["--config", profile, ...args], { timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true, env: { ...process.env, DOCKER_CONFIG: profile } }, (issue, stdout, stderr) => issue ? reject(Error(`Docker ${args[0]} failed: ${stderr.slice(-1000)} ${trace.slice(-20).join(" | ")}`)) : resolve(stdout))
        child.stdin!.end(input)
    })
    let created = false
    try {
        await run(["login", address, "--username", "owner", "--password-stdin"], "synthetic-client-token\n")
        await run(["import", "--change", `LABEL jazu.validation=${basename(root)}`, "--change", 'CMD ["true"]', "-", tag], Buffer.alloc(1024))
        created = true
        await run(["push", tag])
        assert.equal((await registry_response(new Request(`http://${address}/v2/demo/tags/list`), config, throttle)).status, 401)
        const result = JSON.parse(await run(["manifest", "inspect", "--insecure", tag]))
        assert.equal(result.schemaVersion, 2); assert.match(result.config.digest, /^sha256:[a-f0-9]{64}$/)
        return { pushed: true, inspected: true }
    } finally {
        if (created) await run(["image", "rm", tag]).catch(() => {})
        await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() })
        assert.equal(dirname(resolve(root)), resolve(tmpdir())); assert.ok(basename(root).startsWith("jazu-oci-client-"))
        rmSync(root, { recursive: true, force: true })
    }
}
