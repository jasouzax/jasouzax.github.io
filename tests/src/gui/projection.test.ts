import { test } from "node:test"
import assert from "node:assert/strict"
import { project_rectangle } from "../../../src/gui/wm/projection.ts"
import { Window_Manager } from "../../../src/gui/wm.ts"
import { parse_desktop_request } from "../../../shared/host/desktop.ts"
test("native slots translate browser zoom and X11 scale and clip to trusted content bounds", () => {
    assert.deepEqual(project_rectangle({ x: 10, y: 20, width: 100, height: 50 }, { x: -800, y: 30, width: 800, height: 600 }, 2, 1.5), { x: -1170, y: 105, width: 300, height: 150 })
    assert.deepEqual(project_rectangle({ x: -20, y: -10, width: 1000, height: 1000 }, { x: 0, y: 30, width: 800, height: 600 }, 1, 1), { x: 0, y: 30, width: 800, height: 600 })
    assert.throws(() => project_rectangle({ x: 900, y: 0, width: 10, height: 20 }, { x: 0, y: 0, width: 800, height: 600 }, 1, 1), /outside/)
    for (const value of [NaN, 0, Infinity, -1]) assert.throws(() => project_rectangle({ x: 0, y: 0, width: 10, height: 20 }, { x: 0, y: 0, width: 800, height: 600 }, value, 1))
    assert.throws(() => parse_desktop_request({ op: "window_visible", id: "1", visible: "false" }))
    assert.throws(() => parse_desktop_request({ op: "project", id: "1", rect: { x: 0, y: 0, width: NaN, height: 10 } }))
    assert.deepEqual(project_rectangle({ x: 10, y: 20, width: 100, height: 50 }, { x: 1920, y: 0, width: 800, height: 600 }, 1, 1.5, { x: 1920, y: 0 }), { x: 1935, y: 30, width: 150, height: 75 })
})
test("native hiding is reversible, idempotent and preserves a Hyprland client's workspace", async () => {
    for (const backend of ["i3", "sway", "x11", "hyprland"] as const) {
        const calls: [string, string[]][] = [], id = backend === "hyprland" || backend === "x11" ? "0xabc" : "12"
        const wm = new Window_Manager(backend, async (file, args) => { calls.push([file, args]); return args.includes("clients") ? JSON.stringify([{ address: id, workspace: { id: 4 } }]) : backend === "i3" || backend === "sway" ? '[{"success":true}]' : "ok" })
        await wm.visible(id, true); assert.equal(calls.length, 0)
        await wm.visible(id, false); const hidden = calls.length; await wm.visible(id, false); assert.equal(calls.length, hidden)
        await wm.visible(id, true); const shown = calls.length; await wm.visible(id, true); assert.equal(calls.length, shown)
        if (backend === "hyprland") assert.deepEqual(calls.at(-1), ["hyprctl", ["dispatch", "movetoworkspacesilent", "4,address:0xabc"]])
        if (backend === "i3" || backend === "sway") assert.match(calls.at(-1)![1].join(" "), /scratchpad show/)
        await assert.rejects(wm.visible("1];exec sh", false), /Invalid/)
    }
})

test("leaving a desktop restores windows even when a hide operation is still in flight", async () => {
    const calls: string[][] = []
    let release!: () => void
    const delayed = new Promise<void>(resolve => { release = resolve })
    const manager = new Window_Manager("sway", async (_file, args) => { calls.push(args); if (args.join(" ").includes("move scratchpad")) await delayed; return '[{"success":true}]' })
    const hiding = manager.visible("12", false)
    assert.equal(manager.has_hidden, true)
    const restoring = manager.restore_visibility()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(calls.length, 1)
    release(); await hiding; await restoring
    assert.equal(manager.has_hidden, false)
    assert.match(calls[1].join(" "), /scratchpad show/)
})

test("X11 client origins use native geometry rather than compositor frame offsets", async () => {
    const manager = new Window_Manager("x11", async (file, args) => { assert.equal(file, "xdotool"); assert.deepEqual(args, ["getwindowgeometry", "--shell", "0xabc"]); return "WINDOW=2748\nX=1922\nY=43\nWIDTH=800\nHEIGHT=600\n" })
    assert.deepEqual(await manager.client_origin({ id: "0xabc", title: "Desktop", app: "JAZU", x: 1920, y: 0, width: 800, height: 600 }), { x: 1922, y: 43 })
})
