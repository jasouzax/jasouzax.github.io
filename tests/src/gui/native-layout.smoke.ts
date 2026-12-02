/* Run only as Electron's main entry inside the isolated Xvfb/i3 acceptance container. */
import { app, BrowserWindow } from "electron"
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { setTimeout } from "node:timers/promises"
import { once } from "node:events"
import { desktop_service } from "../../../src/gui/host/desktop.ts"
import { Window_Manager } from "../../../src/gui/wm.ts"
const backend = process.env.SWAYSOCK ? "sway" : "i3"
app.setPath("userData", `/tmp/native-layout-${backend}-profile`)
void app.whenReady().then(async () => {
    let status = 1, terminal: ReturnType<typeof spawn> | undefined
    try {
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
        const loaded = once(window.webContents, "did-finish-load"); window.reload(); await loaded; await setTimeout(300)
        assert(!scratchpad(), "Reload restores native windows before replacing the renderer")
        await request({ op: "window_visible", id: target.id, visible: false }); assert(scratchpad())
        const closed = once(window, "closed"); window.close(); await closed
        assert(!scratchpad(), "Closing the desktop restores hidden applications")
        await manager.act("window_close", target.id)
        console.log(`Real Electron viewport projection, zoom, self-frame exclusion, reload and close restoration pass (${backend})`)
        status = 0
    } catch (error) { console.error(error) }
    finally { terminal?.kill(); app.exit(status) }
})
