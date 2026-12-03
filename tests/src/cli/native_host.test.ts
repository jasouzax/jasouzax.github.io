import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { native_host_command } from "../../../src/cli/native_host.ts"
import { Frame_Reader } from "../../../shared/host/frame.ts"

test("native-host dispatch keeps CLI text out of native messaging stdout", async () => {
    const child = spawn(process.execPath, [fileURLToPath(new URL("../../../src/main.ts", import.meta.url)), "native-host"], { windowsHide: true, stdio: "pipe" })
    const reader = new Frame_Reader(), replies: any[] = []; let invalid = false
    child.stdout.on("data", bytes => { try { replies.push(...reader.push(bytes)) } catch { invalid = true } })
    let errors = ""; child.stderr.on("data", bytes => { errors += bytes })
    const timer = setTimeout(() => child.kill(), 10000)
    const code = await new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("exit", resolve); child.stdin.end() })
    clearTimeout(timer)
    assert(!invalid, "stdout must contain native frames, never scheduler prefixes or help")
    assert.equal(replies.length, 1)
    // A platform without its PTY prerequisite reports a framed preflight failure.
    assert(["host_ready", "host_error"].includes(replies[0].type))
    assert.equal(code, replies[0].type === "host_ready" ? 0 : 1)
    assert(!errors.includes("Unknown action"))
})

test("native-host rejects another extension before starting a host", async () => {
    await assert.rejects(native_host_command(["chrome-extension://untrusted/"]), /pinned extension/)
    await assert.rejects(native_host_command(["arbitrary-command"]), /pinned extension/)
})

test("native-host installation targets only an explicit test profile and the public unpacked package", async () => {
    const root = mkdtempSync(join(tmpdir(), "native-host-cli-")), profile = join(root, "profile with spaces")
    try {
        await native_host_command(["install", "--origin", "http://localhost:8181", "--user-data-dir", profile], root)
        const extension = join(root, ".cache/extension"), launcher = readFileSync(join(extension, "host/jazu-host"), "utf8")
        assert(launcher.includes("ELECTRON_RUN_AS_NODE=1")); assert(launcher.includes("'native-host'"))
        assert.deepEqual(JSON.parse(readFileSync(join(extension, "allowed_origins.json"), "utf8")), ["http://localhost:8181"])
        const manifest = JSON.parse(readFileSync(join(profile, "NativeMessagingHosts/jazu.desk.host.json"), "utf8"))
        assert.equal(manifest.path, join(extension, "host/jazu-host")); assert.equal(manifest.allowed_origins.length, 1)
        await native_host_command(["install", "--uninstall", "--user-data-dir", profile], root)
        assert(!existsSync(join(extension, "host/jazu-host"))); assert(!existsSync(join(profile, "NativeMessagingHosts/jazu.desk.host.json")))
    } finally { rmSync(root, { recursive: true, force: true }) }
})
