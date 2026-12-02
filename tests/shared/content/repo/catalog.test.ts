import { test } from "node:test"
import assert from "node:assert/strict"
import { public_repository_catalog, read_public_repository } from "../../../../shared/content/repo/catalog.ts"
import { repo_sources } from "../../../../shared/content/repo.ts"
import type { Project_Declaration } from "../../../../shared/content/pipeline.ts"
import { public_repository_url } from "../../../../shared/content/repo/public.ts"

const project = (repo: string, extra: Partial<Project_Declaration> = {}): Project_Declaration => ({ private: false, pipelines: {}, sources: repo_sources(repo), ...extra })
test("public catalogs preserve provider order and exclude private fields, projects and nonpublic endpoints", async () => {
    const result = await public_repository_catalog(new Map([
        ["public-project", project('git:https://github.com/example/one.git,git:https://codeberg.org/example/two.git,npm:@example/library,pypi:Example_Package,docker:ghcr.io/example/image,deb:https://packages.example.net/apt,rpm:https://packages.example.net/rpm', { collaborators: ['synthetic-private@example.net'] })],
        ["private-project", project('git:https://github.com/example/private.git', { private: true })],
        ["restricted-project", project('git:https://github.com/example/restricted.git', { confidential: true })],
        ["local-project", project('git:git@example.net:repo.git,git:https://127.0.0.1/private.git,git:https://personal-server.example.com/project.git')],
    ]), 'example.com')
    assert.deepEqual(Object.keys(result), ['local-project','public-project'])
    assert.deepEqual(result['local-project'].sources, [])
    assert.deepEqual(result['public-project'].sources.map(source => source.type), ['git','git','npm','pypi','docker','deb','rpm'])
    assert.equal(result['public-project'].sources[3].value, 'example-package')
    const serialized = JSON.stringify(result)
    assert(!/synthetic-private|private-project|restricted-project|127\.0\.0\.1|personal-server/.test(serialized))
    assert.deepEqual(await read_public_repository(result['public-project'], 'example.com'), result['public-project'])
})

test("catalog revisions change with provider order and fail closed on tampering or unexpected metadata", async () => {
    const sources = 'git:https://github.com/example/one.git,git:https://codeberg.org/example/two.git'
    const first = (await public_repository_catalog(new Map([['demo',project(sources)]]))).demo
    const second = (await public_repository_catalog(new Map([['demo',project(sources.split(',').reverse().join(','))]]))).demo
    assert.notEqual(first.revision, second.revision)
    for (const entry of [{ ...first, credentials: 'synthetic-value' }, { ...first, sources: second.sources }, { ...first, sources: [{ type: 'git', value: 'https://localhost/private.git' }] }, { ...first, sources: [{ ...first.sources[0], token: 'synthetic-token' }] }, { ...first, version: 2 }]) assert.equal(await read_public_repository(entry), null)
})

test("public endpoints exclude credentials, ports, local addresses and own-host aliases", () => {
    for (const url of ['http://github.com/example/project', 'https://user:synthetic-password@github.com/example/project', 'https://github.com:8443/example/project', 'https://127.1/project', 'https://[::1]/project', 'https://node.internal/project', 'https://personal-server.example.com./project']) assert.equal(public_repository_url(url, 'example.com'), null)
    assert.equal(public_repository_url('https://github.com./example/project', 'example.com')?.hostname, 'github.com')
})
