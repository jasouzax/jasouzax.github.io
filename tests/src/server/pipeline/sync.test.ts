import { test } from "node:test"
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { load_server_config, repository_path } from "../../../../src/server/config/repositories.ts"
import { sync_upstream, push_upstream } from "../../../../src/server/pipeline/sync.ts"
const git = (directory: string, ...args: string[]) => execFileSync('git', ['-c','user.name=Synthetic','-c','user.email=synthetic@example.net','-c','commit.gpgsign=false','-C',directory,...args], { encoding: 'utf8', stdio: ['ignore','pipe','pipe'], windowsHide: true }).trim()
function fixture() {
    const root = mkdtempSync(join(tmpdir(), 'jazu-ordered-git-')), work = join(root, 'work'), alternate = join(root, 'alternate.git'), file = join(root, 'server.json')
    mkdirSync(work); mkdirSync(join(root, 'site')); mkdirSync(join(root, 'repos'))
    git(work, 'init','-qb','master'); writeFileSync(join(work, 'version'), 'one'); git(work, 'add','.'); git(work, 'commit','-qm','first')
    const first = git(work, 'rev-parse','HEAD')
    git(root, 'clone','--bare','-q',work,alternate)
    const settings = { site: { project: 'sample', dir: 'site', branch: 'master' }, upstream: { remote: join(root, 'missing.git'), alternatives: [alternate], branch: 'master' } }
    writeFileSync(file, JSON.stringify(settings))
    const config = load_server_config(file), hub = repository_path(config, 'sample')
    git(root, 'init','--bare','-q','--initial-branch=master',hub)
    return { root, work, alternate, first, config, hub, close: () => rmSync(root, { recursive: true, force: true }) }
}
test('read synchronization tries the next Git provider, while a push never falls back or reports a secondary as pushed', async () => {
    const f = fixture()
    try {
        assert.equal((await sync_upstream(f.config))?.status, 'imported')
        assert.equal(git(f.hub, 'rev-parse','master'), f.first)
        writeFileSync(join(f.work, 'version'), 'two'); git(f.work, 'add','.'); git(f.work, 'commit','-qm','second')
        const second = git(f.work, 'rev-parse','HEAD'); git(f.work, 'push','-q',f.alternate,'master')
        assert.equal((await sync_upstream(f.config))?.status, 'imported')
        assert.equal(git(f.hub, 'rev-parse','master'), second)
        await assert.rejects(push_upstream(f.config, second), /Cannot fetch upstream/)
        assert.equal(git(f.alternate, 'rev-parse','master'), second)
    } finally { f.close() }
})
test('the first reachable provider wins, and a rewritten primary is rejected rather than hidden by a fallback', async () => {
    const f = fixture()
    try {
        const primary = join(f.root, 'primary.git'); git(f.root, 'clone','--bare','-q',f.work,primary)
        f.config.upstream!.remote = primary
        writeFileSync(join(f.work, 'version'), 'newer alternate'); git(f.work, 'add','.'); git(f.work, 'commit','-qm','alternate advancement'); git(f.work, 'push','-q',f.alternate,'master')
        assert.equal((await sync_upstream(f.config))?.status, 'imported')
        assert.equal(git(f.hub, 'rev-parse','master'), f.first)
        git(f.work, 'checkout','--orphan','rewritten'); git(f.work, 'add','.'); git(f.work, 'commit','-qm','unrelated history'); git(f.work, 'push','-q','--force',primary,'HEAD:master')
        const result = await sync_upstream(f.config)
        assert.equal(result?.status, 'error'); assert.match(result!.message!, /history was rewritten/)
        assert.equal(git(f.hub, 'rev-parse','master'), f.first)
    } finally { f.close() }
})
