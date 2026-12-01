import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { open_pty } from "../../../shared/host/pty.ts"
import { compile_windows_pty } from "../../../src/action/build/native.ts"

test("ConPTY preserves Unicode, embedded quotes and trailing slashes in native argv", { skip: process.platform !== "win32" }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-pty-argv-")), helper = join(root, "pty_win.exe")
    try {
        compile_windows_pty(process.cwd(), helper)
        const args = ['a"b', '日\\', 'space path\\'], chunks: Buffer[] = []
        let session: ReturnType<typeof open_pty> | undefined, timer: ReturnType<typeof setTimeout>
        const code = await new Promise<number>((resolve, reject) => {
            timer = setTimeout(() => { session?.close(); reject(new Error("Native argv check timed out")) }, 15000)
            session = open_pty({ shell: process.execPath, shell_args: ["-e", "process.stdout.write(Buffer.from(JSON.stringify(process.argv.slice(1))).toString('base64'))", ...args], cols: 300, rows: 24, cwd: root, env: process.env, backend: "conpty", helper }, { on_data: bytes => chunks.push(bytes), on_exit: resolve })
        }).finally(() => clearTimeout(timer!))
        assert.equal(code, 0)
        assert(Buffer.concat(chunks).includes(Buffer.from(Buffer.from(JSON.stringify(args)).toString("base64"))))
    } finally { rmSync(root, { recursive: true, force: true }) }
})
