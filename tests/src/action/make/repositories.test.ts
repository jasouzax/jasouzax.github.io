import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { load_site } from "../../../../engine/load/model.ts"
import { load_config } from "../../../../shared/config.ts"
import { new_diagnostics } from "../../../../shared/diag.ts"
import { local_repository_snapshots } from "../../../../src/action/make/repositories.ts"

test("local public repository heads advance without fetching or exposing private and archived projects", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-local-snapshots-")), work = join(root, "work"), repos = join(root, ".server/repos")
    const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim()
    try {
        mkdirSync(join(root, "content")); mkdirSync(repos, { recursive: true }); mkdirSync(work)
        writeFileSync(join(root, "config.json"), JSON.stringify({ base_url: "https://example.com" }))
        writeFileSync(join(root, "content/projects.xml"), ["alpha", "hidden", "archived", "confidential"].map(id => `<project id="${id}" name="${id}" date="2026" repo="git.example/${id}"${id === "confidential" ? " confidential" : ""}><pipeline branch="staging"/></project>`).join("\n"))
        writeFileSync(join(root, ".server/server.json"), JSON.stringify({ site: { project: "engine", dir: root, branch: "staging" }, projects: { hidden: { visibility: "private" }, archived: { active: false } } }))
        git(root, "init", "--bare", "-b", "staging", join(repos, "alpha.git"))
        git(work, "init", "-b", "staging"); git(work, "config", "user.name", "Fixture"); git(work, "config", "user.email", "fixture@example.test")
        git(work, "commit", "--allow-empty", "-m", "test: seed public repository"); git(work, "push", join(repos, "alpha.git"), "staging")
        const model = load_site(root, await load_config(root), new_diagnostics(), new Date("2026-12-03"))
        const environment = { ...process.env, JAZU_SERVER_CONFIG: join(root, ".server/server.json") }
        const first = local_repository_snapshots(model, environment)
        assert.deepEqual(Object.keys(first), ["alpha"]); assert.equal(first.alpha.branches.staging, git(work, "rev-parse", "HEAD"))
        git(work, "commit", "--allow-empty", "-m", "test: advance public repository"); git(work, "push", join(repos, "alpha.git"), "staging")
        const next = local_repository_snapshots(model, environment)
        assert.notEqual(next.alpha.branches.staging, first.alpha.branches.staging)
        assert.equal(next.alpha.branches.staging, git(work, "rev-parse", "HEAD"))
        assert(!JSON.stringify(next).includes(repos))
    } finally { rmSync(root, { recursive: true, force: true }) }
})
