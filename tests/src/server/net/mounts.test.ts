import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { node_mounts } from "../../../../src/server/net/mounts.ts"

test("repo mounts expose existing active working trees and exclude private settings and archived projects", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-node-mounts-"))
    try {
        const file = join(root, "server.json"), site = join(root, "site"), counter = join(root, "counter")
        mkdirSync(site); mkdirSync(counter)
        writeFileSync(file, JSON.stringify({ repos_dir: "repos", state_dir: "state", site: { project: "jazu", dir: site, branch: "staging" }, projects: { counter: { dir: counter, active: true }, archive: { dir: counter, active: false } }, collaborators: {} }))
        const env = { JAZU_SERVER_CONFIG: file, JAZU_NODE_ROLES: "repo,api" }
        assert.deepEqual(node_mounts(root, env), { "/srv/projects/jazu": site, "/srv/projects/counter": counter })
        assert.deepEqual(node_mounts(root, { ...env, JAZU_NODE_ROLES: "api" }), {})
    } finally { rmSync(root, { recursive: true, force: true }) }
})
