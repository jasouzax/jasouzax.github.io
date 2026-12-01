import { test } from "node:test"
import assert from "node:assert/strict"
import { Terminal_Control } from "../../../desk/server/terminal_control.ts"

test("network commands require typed input at a prompt and clear the native command line", () => {
    const control = new Terminal_Control()
    assert.deepEqual(control.input("switchnet office\r"), [{ bytes: "switchnet office\r" }])
    assert.equal(control.output("\x1b]133;"), "")
    assert.equal(control.output("A\x07user@home:~$ "), "user@home:~$ ")
    const parts = control.input("switchnet alpa\bha\r")
    assert.deepEqual(parts.at(-1), { control: { kind: "switch", id: "alpha" } })
    assert((parts[0] as { bytes: string }).bytes.endsWith("\x15\r"))
    assert.deepEqual(control.input("switchnet office\r"), [{ bytes: "switchnet office\r" }], "applications receive raw input until the next prompt")
})
test("one-off commands, previous node and network paths are parsed without interpreting shell history escapes", () => {
    const control = new Terminal_Control(), prompt = () => control.output("\x1b]133;A\x07")
    prompt(); assert.deepEqual(control.input("onnet office printf 'hello world'\r").at(-1), { control: { kind: "once", id: "office", command: "printf 'hello world'" } })
    prompt(); assert.deepEqual(control.input("switchnet -\r").at(-1), { control: { kind: "switch", id: "-" } })
    prompt(); assert.deepEqual(control.input("cd /net/office/home/user\r").at(-1), { control: { kind: "switch", id: "office", cwd: "/home/user" } })
    prompt(); assert.equal(control.input("\x1b[Aonnet office echo history\r").some(part => "control" in part), false)
    assert.equal(control.output("onnet office echo output\r\n"), "onnet office echo output\r\n")
})
