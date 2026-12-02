/* Optional live acceptance, restricted to an isolated headless compositor. */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { setTimeout } from "node:timers/promises"
import { Window_Manager } from "../../../src/gui/wm.ts"
import { Native_IO } from "../../../src/gui/io.ts"
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
assert.equal(process.env.WLR_BACKENDS, "headless", "This acceptance test requires an isolated Sway instance")
const manager = new Window_Manager("sway"), terminal = spawn("foot", ["--title=JAZU Sway test", "sleep", "60"], { stdio: "ignore" })
const fixture = mkdtempSync(join(tmpdir(), "jazu-wayland-keys-"))
let input: ReturnType<typeof spawn> | undefined
try {
    let target
    for (let retry = 0; retry < 60 && !target; retry++) { target = (await manager.windows()).find(item => item.title === "JAZU Sway test"); if (!target) await setTimeout(100) }
    assert(target, "Sway discovers the actual Wayland client")
    await manager.act("place", target.id, { x: 100, y: 100, width: 600, height: 400 })
    await manager.act("focus", target.id); await setTimeout(200)
    const moved = (await manager.windows()).find(item => item.id === target!.id)!
    assert(Math.abs(moved.x - 100) < 5, JSON.stringify(moved)); assert(Math.abs(moved.y - 100) < 5, JSON.stringify(moved))
    assert(Math.abs(moved.width - 600) < 10, JSON.stringify(moved)); assert(Math.abs(moved.height - 400) < 30, JSON.stringify(moved))
    await manager.visible(target.id, false); await setTimeout(200)
    assert((await manager.windows()).some(item => item.id === target!.id))
    await manager.visible(target.id, true)
    await manager.act("place", target.id, { x: 200, y: 150, width: 500, height: 300 })
    await setTimeout(200)
    const restored = (await manager.windows()).find(item => item.id === target!.id)!
    assert(Math.abs(restored.x - 200) < 5); assert(Math.abs(restored.y - 150) < 5)
    await manager.act("window_close", target.id)
    console.log("Live headless Sway placement, resize, scratchpad restoration, focus and close pass")
    const output = join(fixture, "typed.txt")
    input = spawn("foot", ["--title=JAZU Wayland Input", "python3", "-c", `import sys;open(${JSON.stringify(output)},'w').write(sys.stdin.readline())`], { stdio: "ignore" })
    let keyboard
    for (let retry = 0; retry < 60 && !keyboard; retry++) { keyboard = (await manager.windows()).find(item => item.title === "JAZU Wayland Input"); if (!keyboard) await setTimeout(100) }
    assert(keyboard, "The isolated Wayland input client opened")
    await manager.act("focus", keyboard.id)
    const io = new Native_IO()
    for (const key of ["h", "i", "Control+u", "o", "k", "Enter"]) await io.key(key)
    for (let retry = 0; retry < 30 && (!existsSync(output) || !readFileSync(output, "utf8")); retry++) await setTimeout(100)
    assert.equal(readFileSync(output, "utf8"), "ok\n")
    console.log("Live Wayland key input and modifier release pass")
} finally { terminal.kill(); input?.kill(); rmSync(fixture, { recursive: true, force: true }) }
