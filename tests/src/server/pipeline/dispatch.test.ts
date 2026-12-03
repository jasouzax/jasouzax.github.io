import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { once } from "node:events"
import { load_server_config, repository_path } from "../../../../src/server/config/repositories.ts"
import { sync_repositories } from "../../../../src/server/repo/git/hooks.ts"
import { personal_server } from "../../../../src/server/repo/index.ts"
import { pending } from "../../../../src/server/pipeline/queue.ts"
import { sign_origin } from "../../../../shared/sign.ts"

const secret = "synthetic-pipeline-origin-secret-with-32-characters"
function git(dir: string, ...args: string[]) { return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-C", dir, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim() }

test("a real signed node signal fetches its configured ref once and rejects cross-branch or unknown dispatch", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-pipeline-dispatch-")), site = join(root, "site")
    mkdirSync(join(site, "content"), { recursive: true })
    writeFileSync(join(site, "content/projects.xml"), '<project id="demo" name="Demo" date="2026" repo="https://github.com/team/demo.git"><pipeline branch="staging"/><pipeline branch="master"/></project>')
    git(site, "init", "-qb", "staging"); git(site, "add", "."); git(site, "commit", "-qm", "initial")
    const commit = git(site, "rev-parse", "HEAD"), file = join(root, "server.json")
    writeFileSync(file, JSON.stringify({ site: { project: "demo", dir: "site", branch: "staging" }, repos_dir: "repos", state_dir: "state" }))
    const config = load_server_config(file)
    sync_repositories(config)
    git(repository_path(config, "demo"), "config", `url.${site.replace(/\\/g, "/")}.insteadOf`, "https://github.com/team/demo.git")
    const server = personal_server({ secret, repositories: {}, port: 0, config, roles: ["pipeline"], engine_branch: "staging" })
    await once(server, "listening")
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`
    const body = { project: "demo", repository: "team/demo", branch: "staging", commit }
    const send = async (value: unknown, client = "pipeline-sync", signed = true) => {
        const request = new Request(base + "/pipeline/sync", { method: "POST", body: JSON.stringify(value) })
        return fetch(new Request(request, { headers: signed ? await sign_origin(request, secret, client) : undefined }))
    }
    try {
        assert.equal((await send(body, "pipeline-sync", false)).status, 401)
        assert.equal((await send(body, "pipeline")).status, 401)
        assert.equal((await send({ ...body, branch: "master" })).status, 403)
        assert.equal((await send({ ...body, project: "unknown" })).status, 404)
        assert.equal((await send({ ...body, repository: "other/demo" })).status, 404)
        const response = await send(body)
        assert.equal(response.status, 202, await response.clone().text())
        assert.equal((await response.json() as any).data.commit, commit)
        assert.equal(pending(config.state_dir).length, 1)
        assert.equal(pending(config.state_dir)[0].job.commit, commit)
        assert.equal((await send(body)).status, 202)
        assert.equal(pending(config.state_dir).length, 1)
        assert.equal(git(repository_path(config, "demo"), "rev-parse", "refs/heads/staging"), commit)
        assert.throws(() => git(repository_path(config, "demo"), "rev-parse", "--verify", "refs/heads/master"))
    } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); rmSync(root, { recursive: true, force: true }) }
})
