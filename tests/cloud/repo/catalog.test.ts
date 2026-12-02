import { test } from "node:test"
import assert from "node:assert/strict"
import { repository_catalog_entry } from "../../../cloud/repo/catalog.ts"
import { public_repository_catalog } from "../../../shared/content/repo/catalog.ts"
test("the edge reads only versioned public KV entries and fails closed for malformed or withdrawn metadata", async () => {
    const catalog = await public_repository_catalog(new Map([['jazu', { private: false, pipelines: {}, remote: 'https://github.com/example/project.git' }]]), 'example.com')
    const calls: string[] = []
    const env = { DOMAIN: 'example.com', REPOSITORIES: { get: async (key: string) => { calls.push(key); return key === 'repo:jazu' ? JSON.stringify(catalog.jazu) : null } } }
    assert.deepEqual(await repository_catalog_entry(env, 'jazu'), catalog.jazu)
    assert.equal(await repository_catalog_entry(env, 'unknown'), null)
    assert.equal(await repository_catalog_entry(env, '../private'), null)
    assert.deepEqual(calls, ['repo:jazu','repo:unknown'])
    for (const text of ['{', JSON.stringify({ ...catalog.jazu, private: true }), JSON.stringify({ ...catalog.jazu, revision: '0'.repeat(64) }), 'x'.repeat(1024 * 1024 + 1)]) assert.equal(await repository_catalog_entry({ DOMAIN: env.DOMAIN, REPOSITORIES: { get: async () => text } }, 'jazu'), null)
    await assert.rejects(repository_catalog_entry({ DOMAIN: env.DOMAIN, REPOSITORIES: { get: async () => { throw Error('synthetic internal provider error') } } }, 'jazu'), /^Error: Public repository metadata is unavailable$/)
})
