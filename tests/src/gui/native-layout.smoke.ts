/* Run only as Electron's main entry inside the isolated Xvfb/i3 acceptance container. */
import { app, BrowserWindow } from "electron"
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { setTimeout } from "node:timers/promises"
import { once } from "node:events"
import { desktop_service } from "../../../src/gui/host/desktop.ts"
import { Window_Manager } from "../../../src/gui/wm.ts"
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from "node:fs"
const backend = process.env.SWAYSOCK ? "sway" : "i3"
app.setPath("userData", `/tmp/native-layout-${backend}-profile`)
void app.whenReady().then(async () => {
    let status = 1, terminal: ReturnType<typeof spawn> | undefined
    const audio_fixture = mkdtempSync("/tmp/jazu-native-audio-stub-"), previous_path = process.env.PATH
    try {
        const pid_file = audio_fixture + "/recorder.pid"
        writeFileSync(audio_fixture + "/pw-cat", "#!/usr/local/bin/node\nconst fs=require('node:fs');if(process.argv.includes('--help')){console.log('  --raw RAW mode');process.exit(0)}fs.writeFileSync("+JSON.stringify(pid_file)+",String(process.pid));setInterval(()=>process.stdout.write(Buffer.alloc(384)),20);process.on('SIGTERM',()=>process.exit(0));\n", { mode: 0o755 })
        process.env.PATH = audio_fixture + ":" + previous_path
        const recorder_stopped = async () => {
            const pid = Number(readFileSync(pid_file, "utf8")); assert(Number.isSafeInteger(pid) && pid > 1)
            for (let i = 0; i < 30; i++) { try { process.kill(pid, 0) } catch (error) { if ((error as NodeJS.ErrnoException).code === "ESRCH") return; throw error }; await setTimeout(50) }
            throw new Error("The desktop left its audio recorder running")
        }
        const window = new BrowserWindow({ title: "JAZU Projection Proof", width: 1000, height: 700, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } })
        await window.loadURL("data:text/html,<title>JAZU Projection Proof</title><p>Native viewport fixture</p>")
        const request = desktop_service(window), manager = new Window_Manager(backend)
        terminal = backend === "sway" ? spawn("foot", ["--title=JAZU Projected Client", "sleep", "60"], { stdio: "ignore" }) : spawn("xterm", ["-title", "JAZU Projected Client", "-e", "sleep", "60"], { stdio: "ignore" })
        let target
        for (let i = 0; i < 50 && !target; i++) { target = (await manager.windows()).find(item => item.title === "JAZU Projected Client"); if (!target) await setTimeout(100) }
        assert(target)
        const listed = await request({ op: "windows" }) as { id: string, title: string }[]
        assert(listed.some(item => item.id === target!.id))
        assert(!listed.some(item => item.title === window.getTitle()), "The bridge excludes its own native frame")
        window.webContents.setZoomFactor(1.25)
        const viewport = window.getContentBounds()
        const frame = (await manager.windows()).find(item => item.title === window.getTitle())!, outer = window.getBounds()
        const origin = backend === "sway" ? { x: frame.client!.x + viewport.x - outer.x, y: frame.client!.y + viewport.y - outer.y } : viewport
        await request({ op: "project", id: target.id, rect: { x: 40, y: 60, width: 320, height: 200 } })
        await setTimeout(300)
        const moved = (await manager.windows()).find(item => item.id === target!.id)!
        assert(Math.abs(moved.x - (origin.x + 50)) < 5, JSON.stringify({ moved, viewport, origin }))
        assert(Math.abs(moved.y - (origin.y + 75)) < 5, JSON.stringify({ moved, viewport, origin }))
        assert(Math.abs(moved.width - 400) < 10); assert(Math.abs(moved.height - 250) < 30)
        const scratchpad = () => {
            const tree = JSON.parse(execFileSync(backend === "sway" ? "swaymsg" : "i3-msg", ["-r", "-t", "get_tree"], { encoding: "utf8" }))
            const contains = (node: any): boolean => String(node.id) === target!.id || [...(node.nodes || []), ...(node.floating_nodes || [])].some(contains)
            const hidden = (node: any): boolean => node.name === "__i3_scratch" ? contains(node) : [...(node.nodes || []), ...(node.floating_nodes || [])].some(hidden)
            return hidden(tree)
        }
        await request({ op: "window_visible", id: target.id, visible: false }); assert(scratchpad())
        const first_audio = await request({ op: "audio_start", source: "system" }) as { id: string }
        assert((await request({ op: "audio_read", id: first_audio.id }) as { data: string }).data)
        const loaded = once(window.webContents, "did-finish-load"); window.reload(); await loaded; await setTimeout(300)
        assert(!scratchpad(), "Reload restores native windows before replacing the renderer")
        await recorder_stopped()
        await assert.rejects(request({ op: "audio_read", id: first_audio.id }), /no longer available/)
        await request({ op: "window_visible", id: target.id, visible: false }); assert(scratchpad())
        const second_audio = await request({ op: "audio_start", source: "microphone" }) as { id: string }
        assert((await request({ op: "audio_read", id: second_audio.id }) as { data: string }).data)
        const closed = once(window, "closed"); window.close(); await closed
        assert(!scratchpad(), "Closing the desktop restores hidden applications")
        await recorder_stopped()
        await manager.act("window_close", target.id)
        console.log(`Real Electron viewport projection, zoom, self-frame exclusion, reload and close restoration pass (${backend})`)
        console.log("Real Electron audio recorders stop on reload and close ("+backend+")")
        status = 0
    } catch (error) { console.error(error) }
    finally { terminal?.kill(); process.env.PATH = previous_path; rmSync(audio_fixture, { recursive: true, force: true }); app.exit(status) }
})
