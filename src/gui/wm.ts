/* Native window discovery, focus and placement. One adapter owns each compositor's command dialect. */
import type { Native_Rect, Native_Window, Wm_Backend } from "../../shared/host/desktop.ts"
import { command, type Command } from "./wm/command.ts"
import { I3_Manager } from "./wm/i3.ts"
import { Sway_Manager } from "./wm/sway.ts"
import { Hyprland_Manager } from "./wm/hyprland.ts"
import { X11_Manager } from "./wm/x11.ts"
export function detect_wm(env: NodeJS.ProcessEnv = process.env): Wm_Backend | null {
    if (env.HYPRLAND_INSTANCE_SIGNATURE) return "hyprland"
    if (env.SWAYSOCK) return "sway"
    if (env.I3SOCK) return "i3"
    if (env.DISPLAY) return "x11"
    return null
}
export class Window_Manager {
    private hidden = new Map<string, string>()
    private visibility = Promise.resolve()
    private pending_visibility = 0
    constructor(readonly backend: Wm_Backend, readonly run: Command = command) {}
    private adapter() { return this.backend === "i3" ? new I3_Manager(this.run) : this.backend === "sway" ? new Sway_Manager(this.run) : this.backend === "hyprland" ? new Hyprland_Manager(this.run) : new X11_Manager(this.run) }
    async windows(): Promise<Native_Window[]> {
        const windows = await this.adapter().windows(), ids = new Set(windows.map(item => item.id))
        for (const id of this.hidden.keys()) if (!ids.has(id)) this.hidden.delete(id)
        return windows
    }
    async client_origin(window: Native_Window): Promise<{ x: number, y: number }> {
        if (window.client) return window.client
        if (this.backend !== "x11") return { x: window.x, y: window.y }
        if (!/^0x[\da-f]+$/i.test(window.id)) throw new Error("Invalid native window ID")
        const geometry = await this.run("xdotool", ["getwindowgeometry", "--shell", window.id])
        const x = /^X=(-?\d+)$/m.exec(geometry), y = /^Y=(-?\d+)$/m.exec(geometry)
        if (!x || !y) throw new Error("Cannot locate the native client viewport")
        return { x: Number(x[1]), y: Number(y[1]) }
    }
    get has_hidden(): boolean { return this.hidden.size > 0 || this.pending_visibility > 0 }
    private queue_visibility(operation: () => Promise<void>): Promise<void> {
        this.pending_visibility++
        const result = this.visibility.catch(() => {}).then(operation).finally(() => { this.pending_visibility-- })
        this.visibility = result
        return result
    }
    visible(id: string, visible: boolean): Promise<void> { return this.queue_visibility(() => this.apply_visible(id, visible)) }
    restore_visibility(): Promise<void> {
        return this.queue_visibility(async () => {
            const errors: unknown[] = []
            for (const id of [...this.hidden.keys()]) try { await this.apply_visible(id, true) } catch (error) { errors.push(error) }
            if (errors.length) throw new AggregateError(errors, "Some native windows could not be restored")
        })
    }
    private async apply_visible(id: string, visible: boolean): Promise<void> {
        if (!/^(?:[0-9]{1,16}|0x[a-fA-F0-9]{1,16})$/.test(id)) throw new Error("Invalid native window ID")
        if (visible === !this.hidden.has(id)) return
        if (this.backend === "i3" || this.backend === "sway") {
            if (!/^\d+$/.test(id)) throw new Error("Expected container ID")
            const { check_result } = await import("./wm/tree.ts")
            check_result(await this.run(this.backend === "i3" ? "i3-msg" : "swaymsg", ["-r", `[con_id=${id}] ${visible ? "scratchpad show" : "move scratchpad"}`]))
        } else if (this.backend === "hyprland") {
            if (!/^0x[\da-f]+$/i.test(id)) throw new Error("Expected Hyprland address")
            let workspace = this.hidden.get(id)
            if (!visible) {
                const client = JSON.parse(await this.run("hyprctl", ["-j", "clients"])).find((item: any) => item.address === id)
                if (!client) throw new Error("Native window is no longer available")
                workspace = Number.isSafeInteger(client.workspace?.id) && client.workspace.id > 0 ? String(client.workspace.id) : /^[A-Za-z0-9_-]{1,64}$/.test(client.workspace?.name ?? "") ? `name:${client.workspace.name}` : undefined
                if (!workspace) throw new Error("Cannot restore this native workspace")
            }
            const target = visible ? workspace! : `special:jazu-native-${process.pid}`
            if ((await this.run("hyprctl", ["dispatch", "movetoworkspacesilent", `${target},address:${id}`])).trim() !== "ok") throw new Error("Hyprland rejected visibility change")
            if (!visible) this.hidden.set(id, workspace!)
        } else await this.run(visible ? "wmctrl" : "xdotool", visible ? ["-ia", id] : ["windowminimize", id])
        if (visible) this.hidden.delete(id)
        else if (!this.hidden.has(id)) this.hidden.set(id, "")
    }
    async act(action: "place" | "focus" | "window_close", id: string, rect?: Native_Rect): Promise<void> {
        // IDs must be revalidated even for non-IPC callers: compositor arguments have their own command syntax.
        if (!/^(?:[0-9]{1,16}|0x[a-fA-F0-9]{1,16})$/.test(id)) throw new Error("Invalid native window ID")
        if (action === "place" && (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isInteger) || rect.width < 1 || rect.height < 1 || Math.abs(rect.x) > 65536 || Math.abs(rect.y) > 65536 || rect.width > 32768 || rect.height > 32768)) throw new Error("Invalid native window rectangle")
        await this.adapter().act(action, id, rect)
    }
}
