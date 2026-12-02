import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { publish_repository_sources } from "../../../../src/action/cloud/repositories.ts"
test("repository publication stays offline in dry runs and targets only the selected Worker's namespace", async () => {
    const root = mkdtempSync(join(tmpdir(), 'jazu-public-repositories-')), calls: string[] = []
    const environment = { CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_API_TOKEN: 'synthetic-token' }
    const request: typeof fetch = async (input, init) => {
        const url = new URL(String(input)); calls.push(url.pathname)
        if (url.pathname.endsWith('/settings')) { assert(url.pathname.includes('/staging_worker/')); return Response.json({ success: true, result: { bindings: [{ name: 'REPOSITORIES', type: 'kv_namespace', namespace_id: 'b'.repeat(32) }] } }) }
        if (url.pathname.endsWith('/keys')) return Response.json({ success: true, result: [] })
        const body = String(init?.body)
        assert(body.includes('repo:public-project')); assert(!body.includes('private-project')); assert(!body.includes(environment.CLOUDFLARE_API_TOKEN))
        return Response.json({ success: true, result: { successful_key_count: 1 } })
    }
    try {
        mkdirSync(join(root, 'content'))
        writeFileSync(join(root, 'config.json'), JSON.stringify({ base_url: 'https://example.com' }))
        writeFileSync(join(root, 'content/projects.xml'), '<project id="public-project" name="Public" date="2026" repo="https://github.com/example/public.git"/><project id="private-project" name="Private" date="2026" private="true" repo="https://github.com/example/private.git"/>')
        assert.deepEqual(await publish_repository_sources(root, 'staging_worker', { environment: {}, request, dry_run: true }), { written: 0, pruned: 0, changed: false })
        assert.equal(calls.length, 0)
        assert.deepEqual(await publish_repository_sources(root, 'staging_worker', { environment, request }), { written: 1, pruned: 0, changed: true })
        assert.equal(calls.length, 3)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
