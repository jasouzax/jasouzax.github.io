import { test } from "node:test"
import assert from "node:assert/strict"
import { public_repository_catalog } from "../../../shared/content/repo/catalog.ts"
import { publish_repository_catalog, repository_namespace } from "../../../shared/cloud/repositories.ts"
const credentials = { account: "a".repeat(32), token: "synthetic-only-token" }, namespace = "b".repeat(32)
const ok = (result: unknown, cursor = "") => Response.json({ success: true, result, result_info: { cursor } })
test("publication resolves the selected binding, prunes withdrawn projects first and leaves unrelated keys alone", async () => {
    const catalog = await public_repository_catalog(new Map([['kept', { private: false, pipelines: {}, remote: 'https://github.com/example/kept.git' }], ['new-project', { private: false, pipelines: {}, remote: 'https://codeberg.org/example/new.git' }]]))
    const calls: { url: URL, init?: RequestInit }[] = []
    const request: typeof fetch = async (input, init) => {
        const url = new URL(String(input)); calls.push({ url, init })
        assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer synthetic-only-token')
        assert.equal(init?.redirect, 'error')
        if (url.pathname.endsWith('/settings')) return ok({ bindings: [{ name: 'REPOSITORIES', type: 'kv_namespace', namespace_id: namespace }, { name: 'REGISTRY', type: 'kv_namespace', namespace_id: 'c'.repeat(32) }] })
        if (url.pathname.endsWith('/keys') && !url.searchParams.has('cursor')) return ok([{ name: 'repo:kept', metadata: { revision: catalog.kept.revision } }], 'next-page')
        if (url.pathname.endsWith('/keys')) return ok([{ name: 'repo:withdrawn' }, { name: 'unrelated:key' }, { name: 'repo:__internal' }])
        const values = JSON.parse(String(init?.body))
        return ok({ successful_key_count: values.length, unsuccessful_keys: [] })
    }
    assert.equal(await repository_namespace('staging_worker', credentials, request), namespace)
    assert.deepEqual(await publish_repository_catalog(catalog, namespace, credentials, request), { written: 1, pruned: 1, changed: true })
    assert.equal(calls.at(-2)?.init?.method, 'DELETE')
    assert.deepEqual(JSON.parse(String(calls.at(-2)?.init?.body)), ['repo:withdrawn'])
    assert.deepEqual(JSON.parse(String(calls.at(-1)?.init?.body)).map((row: {key:string}) => row.key), ['repo:new-project'])
})
test("bad catalogs make no requests and provider failures do not expose credential or response text", async () => {
    let calls = 0
    const request: typeof fetch = async () => { calls++; return Response.json({ success: false, errors: [{ message: credentials.token }] }, { status: 403 }) }
    await assert.rejects(publish_repository_catalog({ unsafe: {} } as never, namespace, credentials, request), /nothing was published/)
    assert.equal(calls, 0)
    await assert.rejects(repository_namespace('staging_worker', credentials, request), error => { assert(!String(error).includes(credentials.token)); return /403/.test(String(error)) })
    await assert.rejects(repository_namespace('staging_worker', credentials, async () => ok({ bindings: [] })), /REPOSITORIES namespace/)
})
test("partial bulk success fails publication and a repeated listing cursor cannot loop forever", async () => {
    await assert.rejects(publish_repository_catalog({}, namespace, credentials, async (input) => String(input).includes('/keys') ? ok([{ name: 'repo:withdrawn' }]) : ok({ successful_key_count: 0, unsuccessful_keys: ['repo:withdrawn'] })), /incomplete/)
    await assert.rejects(publish_repository_catalog({}, namespace, credentials, async () => ok([], 'same')), /did not advance/)
})
