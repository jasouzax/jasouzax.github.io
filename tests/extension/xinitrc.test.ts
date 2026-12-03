import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn, execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { install_host } from "../../extension/host/install.ts"
import { stop_tree } from "../../src/cli/schedule/process.ts"

const shell = process.platform === "win32" ? "C:/Program Files/Git/bin/bash.exe" : "/bin/sh"
const posix = (value: string) => value.replaceAll("\\", "/")
const executable = (file: string, source: string) => { writeFileSync(file, "#!/bin/sh\n" + source); chmodSync(file, 0o755) }

async function fixture(mode: string) {
    const root = mkdtempSync(join(tmpdir(), "kiosk-'$literal-")), bin = join(root, "bin"), site = join(root, "public site"), home = join(root, "home"), extension = join(site, ".cache/extension")
    mkdirSync(bin); mkdirSync(home); mkdirSync(extension, { recursive: true }); writeFileSync(join(extension, "manifest.json"), "{}")
    const jazu = join(bin, "jazu tool"), browser = join(bin, "chromium tool")
    executable(jazu, `printf '%s\\n' "$@" > "$TEST_ROOT/server.args"\ntrap 'echo stopped > "$TEST_ROOT/server.stopped"; exit 0' TERM INT HUP\ncase "$TEST_MODE" in\n  fail) exit 7 ;;\n  wrong) echo 'Website ready at http://127.0.0.1:80800'; /bin/sleep 2; exit 7 ;;\n  *) echo '[serve] Website ready at http://127.0.0.1:8080' ;;\nesac\nwhile :; do\n  if [ "$TEST_MODE" = dies ] && [ -f "$TEST_ROOT/browser.started" ]; then exit 7; fi\n  /bin/sleep 0.05\ndone\n`)
    executable(browser, `printf '%s\\n' "$@" > "$TEST_ROOT/browser.args"\necho started > "$TEST_ROOT/browser.started"\ntrap 'echo stopped > "$TEST_ROOT/browser.stopped"; exit 0' TERM INT HUP\nif [ "$TEST_MODE" = browser-fail ]; then exit 9; fi\nif [ "$TEST_MODE" = dies ]; then while :; do /bin/sleep 0.05; done; fi\n/bin/sleep 0.15\nexit 0\n`)
    executable(join(bin, "sleep"), "/bin/sleep 0.03\n")
    const child = spawn(shell, [posix(fileURLToPath(new URL("../../extension/xinitrc.example", import.meta.url)))], { windowsHide: true, detached: process.platform !== "win32", env: { PATH: posix(bin) + ":/usr/bin:/bin", HOME: posix(home), TMPDIR: posix(root), JAZU_DIR: posix(site), JAZU_BIN: posix(jazu), CHROMIUM_BIN: posix(browser), JAZU_KIOSK_PROFILE: posix(join(root, "profile with spaces")), TEST_ROOT: posix(root), TEST_MODE: mode }, stdio: "pipe" })
    let stderr = ""; child.stderr.on("data", bytes => { stderr += bytes })
    let timed_out = false
    const timer = setTimeout(() => { timed_out = true; if (child.pid) void stop_tree(child.pid) }, 20000)
    const code = await new Promise<number | null>((resolve, reject) => { child.once("error", reject); child.once("close", resolve) })
    clearTimeout(timer)
    if (timed_out) { rmSync(root, { recursive: true, force: true }); throw Error(`Kiosk fixture ${mode} exceeded its deadline`) }
    return { root, site, extension, code, stderr, clean: () => rmSync(root, { recursive: true, force: true }) }
}

test("kiosk passes quoted modern CLI/profile arguments and cleans up its server after the browser exits", { skip: !existsSync(shell) }, async () => {
    const f = await fixture("normal")
    try {
        assert.equal(f.code, 0, f.stderr)
        assert.deepEqual(readFileSync(join(f.root, "server.args"), "utf8").trim().split("\n"), ["-ss", "127.0.0.1:8080"])
        const args = readFileSync(join(f.root, "browser.args"), "utf8").trim().split("\n")
        assert(args.includes(`--user-data-dir=${posix(join(f.root, "profile with spaces"))}`)); assert(args.includes(`--load-extension=${posix(f.extension)}`))
        assert(args.includes("--kiosk")); assert(args.includes("http://localhost:8080/desk"))
        assert(existsSync(join(f.root, "server.stopped")))
    } finally { f.clean() }
})

test("failed or wrong-port servers cannot launch Chromium and a later server failure closes the owned browser", { skip: !existsSync(shell), timeout: 60000 }, async () => {
    for (const mode of ["fail", "wrong", "dies", "browser-fail"]) {
        const f = await fixture(mode)
        try {
            assert.notEqual(f.code, 0, mode)
            if (["fail", "wrong"].includes(mode)) assert(!existsSync(join(f.root, "browser.started")), "an arbitrary HTTP responder or wrong readiness URL cannot authorize browser startup")
            if (mode === "dies") assert(existsSync(join(f.root, "browser.stopped")))
            if (mode === "browser-fail") assert.equal(f.code, 9)
        } finally { f.clean() }
    }
})

test("native host launchers quote shell metacharacters without interpreting them", { skip: !existsSync(shell) }, () => {
    const root = mkdtempSync(join(tmpdir(), "host-quote-")), extension = join(root, "extension"), profile = join(root, "profile")
    try {
        mkdirSync(join(extension, "host"), { recursive: true })
        writeFileSync(join(extension, "manifest.json"), readFileSync(new URL("../../extension/manifest.json", import.meta.url)))
        writeFileSync(join(extension, "allowed_origins.json"), '["http://localhost:8080"]')
        const literal = "space ' dollar $HOME `printf injected` $(printf injected)"
        install_host(["--user-data-dir", profile], { extension_dir: extension, command: [posix(process.execPath), "-e", "process.stdout.write(JSON.stringify(process.argv.slice(1)))", literal] })
        const output = execFileSync(shell, [posix(join(extension, "host/jazu-host")), "browser argument"], { windowsHide: true, encoding: "utf8", timeout: 10000 })
        assert.deepEqual(JSON.parse(output), [literal, "browser argument"])
    } finally { rmSync(root, { recursive: true, force: true }) }
})
