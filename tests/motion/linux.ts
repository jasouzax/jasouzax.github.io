/* Run only in an explicitly disposable Linux container, with no host mounts or node-agent startup. */
import { createRequire } from 'node:module'
import { mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { join } from 'node:path'
import { profile_motion, type Motion_Fixture } from './profile.ts'
export async function proof(fixture: Motion_Fixture, tools = '/opt/jazu/runtime/resources/app'): Promise<void> {
    if (process.platform !== 'linux' || process.env.JAZU_DISPOSABLE_MOTION_PROOF !== '1') throw Error('Use an isolated Linux motion-proof container')
    const { _electron } = createRequire(join(tools, 'package.json'))('playwright') as typeof import('playwright')
    const directory = mkdtempSync('/tmp/jazu-motion-')
    writeFileSync(join(directory, 'preload.cjs'), '')
    const server = createServer((_request, response) => { response.setHeader('content-type', 'text/html'); response.end('<!doctype html><title>Isolated motion shell</title>') })
    server.listen(0, '127.0.0.1'); await once(server, 'listening')
    const address = server.address() as { port: number }
    const env = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string,string] => entry[1] !== undefined && entry[0] !== 'ELECTRON_RUN_AS_NODE')), DISPLAY: ':97', JAZU_GUI_PROCESS: '1', JAZU_APP_URL: `http://127.0.0.1:${address.port}/`, JAZU_GUI_RUNTIME: directory, JAZU_GUI_PROFILE: join(directory, 'profile') }
    const display = spawn('/usr/bin/Xvfb', [':97', '-screen', '0', '1440x1000x24', '-nolisten', 'tcp', '-ac'], { stdio: 'ignore' })
    let app: Awaited<ReturnType<typeof _electron.launch>> | undefined
    try {
        for (let attempt = 0; !existsSync('/tmp/.X11-unix/X97'); attempt++) {
            if (attempt >= 100 || display.exitCode !== null) throw Error('The isolated X display did not start')
            await new Promise(done => setTimeout(done, 50))
        }
        // Packaged Electron always starts its packaged entry. Use the GUI's supported entry, then a plain window without its host bridge.
        app = await _electron.launch({ executablePath: '/opt/jazu/runtime/jazu-runtime', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'], env, timeout: 45000 })
        console.log(JSON.stringify({ phase: 'runtime-ready' }))
        const shell = await app.firstWindow({ timeout: 30000 }), opened = app.waitForEvent('window', { timeout: 30000 })
        await app.evaluate(({ BrowserWindow }) => { const window = new BrowserWindow({ show: true, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true } }); void window.loadURL('about:blank') })
        const page = await opened
        await shell.close()
        console.log(JSON.stringify({ phase: 'profile-started' }))
        const result = await profile_motion(page, fixture)
        console.log(JSON.stringify({ platform: process.platform, arch: process.arch, browser: await app.evaluate(() => process.versions.chrome), method: 'Replay actual authored hover keyframes in alternating one-second loops; static controls stay static. Four-millisecond gaps separate paint bursts.', limitations: 'Isolated Electron/Xvfb with software rendering, fallback fonts and frozen unrelated CSS/media; no application scripts, shader scenes or network. Narrow viewport is not a physical phone.', ...result }))
        if (result.samples.some(sample => sample.layouts > 1 || sample.paint_batches > 2)) throw Error('The isolated motion profile found repeated layout or paint')
    } finally { await app?.close(); display.kill(); server.close(); rmSync(directory, { recursive: true, force: true }) }
}
