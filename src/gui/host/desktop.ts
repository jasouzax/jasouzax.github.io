/* Desktop RPC remains in Electron's main process; only the owning top-level localhost frame may call it. */
import { clipboard, screen, type BrowserWindow } from "electron"
import { project_rectangle } from "../wm/projection.ts"
import { homedir, userInfo } from "node:os"
import { isAbsolute, join, parse, relative, resolve, sep } from "node:path"
import { access } from "node:fs/promises"
import { parse_desktop_request, type Desktop_Info } from "../../../shared/host/desktop.ts"
import { confine, handle_fs } from "../../../shared/host/fs.ts"
import { Window_Manager, detect_wm } from "../wm.ts"
import { Native_IO } from "../io.ts"

export function desktop_service(window: BrowserWindow): (request: unknown) => Promise<unknown> {
    const root = resolve(process.env.JAZU_APP_ROOT || parse(homedir()).root)
    const wm = process.platform === "linux" ? detect_wm() : null
    const manager = wm ? new Window_Manager(wm) : null, io = new Native_IO()
    const restore_native = () => manager?.restore_visibility().catch(error => console.error("Native desktop:", error))
    window.webContents.on("did-start-navigation", details => { if (details.isMainFrame && !details.isSameDocument) { io.audio.dispose(); void restore_native() } })
    window.webContents.on("render-process-gone", () => { io.audio.dispose(); void restore_native() })
    let releasing_native = false
    window.on("close", event => {
        io.audio.dispose()
        if (!manager?.has_hidden || releasing_native) return
        event.preventDefault(); releasing_native = true
        void restore_native()?.finally(() => { if (!window.isDestroyed()) window.close() })
    })
    const x11 = wm === "x11" || wm === "i3"
    const own_window = (item: import("../../../shared/host/desktop.ts").Native_Window) => {
        if (!x11) return item.title === window.getTitle()
        const handle = window.getNativeWindowHandle(), id = item.handle ?? item.id
        return handle.length >= 4 && /^0x[\da-f]+$/i.test(id) && BigInt(id) === BigInt(handle.readUInt32LE(0))
    }
    const virtual_path = (path: string) => {
        if (!path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) throw new Error("Expected an absolute desktop filesystem path")
        return join(root, ...path.split("/").filter(Boolean))
    }
    const info = async (): Promise<Desktop_Info> => {
        await access(root)
        const home = relative(root, homedir())
        const inside = home !== ".." && !home.startsWith(`..${sep}`) && !isAbsolute(home)
        return { platform: process.platform, home: inside ? `/${home.split(sep).join("/")}` : "/", root, user: userInfo().username, wm, audio: process.platform === "linux", audio_capture: process.platform === "linux", input: process.platform === "linux" && !!(process.env.DISPLAY || process.env.WAYLAND_DISPLAY || process.env.SWAYSOCK || process.env.HYPRLAND_INSTANCE_SIGNATURE) }
    }
    return async (value: unknown) => {
        const request = parse_desktop_request(value)
        switch (request.op) {
            case "info": return info()
            case "fs": {
                const data = request.request
                const path = await confine(root, virtual_path(data.path))
                const translated = "to" in data ? { ...data, path, to: await confine(root, virtual_path(data.to)) } : { ...data, path }
                // A desktop may browse its root, but deleting or moving the root itself is never a useful file-manager action.
                if (path === root && ["remove", "rename", "copy"].includes(data.op)) throw new Error("Cannot modify the desktop filesystem root")
                return handle_fs(root, translated)
            }
            case "clipboard_read": return { text: await clipboard.readText() }
            case "clipboard_write": await clipboard.writeText(request.text); return {}
            case "volume": return io.volume(request.level, request.muted)
            case "key": await io.key(request.key); return {}
            case "audio_start":
                if (process.platform !== "linux") throw new Error("Native audio capture requires PipeWire on Linux")
                return io.audio.start(request.source)
            case "audio_read": return io.audio.read(request.id)
            case "audio_stop": io.audio.stop(request.id); return {}
            case "windows": return manager ? (await manager.windows()).filter(item => !own_window(item)) : []
            default: {
                if (!manager) throw new Error("No supported window manager is available")
                // Reject stale window IDs, and never manipulate the desktop's own frame through this interface.
                const windows = await manager.windows(), target = windows.find(item => item.id === request.id)
                if (!target || own_window(target)) throw new Error("The native window is no longer available")
                if (request.op === "window_visible") await manager.visible(request.id, request.visible)
                else if (request.op === "project") {
                    const viewport = window.getContentBounds(), scale = x11 ? screen.getDisplayMatching(viewport).scaleFactor : 1
                    const own = windows.find(own_window), outer = window.getBounds()
                    if (x11 && !own) throw new Error("Cannot locate the desktop's native viewport")
                    const client = own ? await manager.client_origin(own) : undefined
                    const origin = client ? { x: client.x + (viewport.x - outer.x) * scale, y: client.y + (viewport.y - outer.y) * scale } : undefined
                    await manager.act("place", request.id, project_rectangle(request.rect, viewport, window.webContents.getZoomFactor(), scale, origin))
                } else await manager.act(request.op, request.id, request.op === "place" ? request.rect : undefined)
                return {}
            }
        }
    }
}
