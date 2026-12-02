import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parseEnv } from "node:util"
import { remove_access } from "../../../../src/action/node/access.ts"
import { disable_node } from "../../../../src/action/node/disable_host.ts"
import { disable_command } from "../../../../src/action/node/disable.ts"
import { with_environment } from "../../../../src/cli/config.ts"
import type { Node_Config } from "../../../../shared/nodes.ts"
import type { Managed_Status, Command } from "../../../../src/action/node/update.ts"

test("removing access preserves other private bytes and treats multiline values as one record", () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-remove-access-")), file = join(root, ".env")
    try {
        const unrelated = "# keep exact bytes\r\nOTHER='first\nSERVER_SSH_PERSONAL=inside another value\nlast'\r\nSERVER_SSH='default@host'\r\n"
        writeFileSync(file, unrelated + "export SERVER_SSH_PERSONAL='user:all#symbols@host' # delete only this\r\nSERVER_SSH_PERSONAL=duplicate@host\r\nTAIL=unchanged\r\n")
        remove_access(file, "personal")
        assert.equal(readFileSync(file, "utf8"), unrelated + "TAIL=unchanged\r\n")
        assert.equal(parseEnv(readFileSync(file, "utf8")).SERVER_SSH_PERSONAL, undefined)
        remove_access(file, "personal")
        assert.equal(readFileSync(file, "utf8"), unrelated + "TAIL=unchanged\r\n")
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("a concurrent updater blocks disabling before any process changes", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-disable-lock-")), calls: string[] = []
    mkdirSync(join(root, ".git")); writeFileSync(join(root, ".git/jazu-update.lock"), "other updater")
    try {
        await assert.rejects(disable_node({ id: "personal", roles: [], deployment: { method: "script", directory: root.replace(/\\/g, "/").replace(/^[A-Za-z]:/, ""), branch: "staging", service: "jazu-personal" } }, async file => { calls.push(file); return "" }, root), /Another node operation/)
        assert.deepEqual(calls, [])
        assert.equal(readFileSync(join(root, ".git/jazu-update.lock"), "utf8"), "other updater")
    } finally { rmSync(root, { recursive: true, force: true }) }
})

for (const init of ["systemd", "openrc", "runit", "container"] as const) test(`${init} disable retains node files and prevents automatic restart`, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-disable-host-")), calls: string[][] = []
    mkdirSync(join(root, ".git")); writeFileSync(join(root, "state.db"), "retained")
    const node: Node_Config = { id: "personal", roles: ["repo"], deployment: { method: init === "container" ? "container" : "script", directory: "/srv/personal", branch: "staging", ...(init === "container" ? { container: "personal" } : { init, service: "jazu-personal" }) } }
    const run: Command = async (file, args) => {
        if (file === "sudo") { file = args[1]; args = args.slice(2) }
        calls.push([file, ...args])
        if (file === "git") return ".git/jazu-update.lock"
        if (args.includes("{{.HostConfig.RestartPolicy.Name}}")) return "unless-stopped"
        if (args.includes("{{.State.Running}}")) return "false"
        if (file === "rc-service" && args.includes("status")) throw Error("stopped")
        if (args.includes("is-active") || args.includes("status")) return "inactive"
        return ""
    }
    try {
        const status = await disable_node(node, run, root)
        assert.equal(status.disabled, true); assert.equal(status.active, false)
        assert.equal(readFileSync(join(root, "state.db"), "utf8"), "retained")
        assert(!existsSync(join(root, ".git/jazu-update.lock")))
        assert(!calls.some(call => call.includes("rm") || call.includes("volume")))
        if (init === "container") { assert(calls.some(call => call.join(" ") === "docker update --restart=no personal")); assert(calls.some(call => call.join(" ") === "docker stop --time 30 personal")) }
        if (init === "systemd") assert(calls.some(call => call.join(" ") === "systemctl disable --now jazu-personal"))
        if (init === "openrc") assert(calls.some(call => call.join(" ") === "rc-update del jazu-personal default"))
    } finally { rmSync(root, { recursive: true, force: true }) }
})

for (const outcome of ["unconfirmed", "failure", "success", "role"] as const) test(`controller disable ${outcome} changes associations only after host confirmation`, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-disable-controller-")), file = join(root, "config.json"), env_file = join(root, ".env")
    const node: Node_Config = { id: "personal", roles: ["repo", "api"], deployment: { method: "script", directory: "/srv/personal", branch: "staging", service: "jazu-personal" } }
    const original = JSON.stringify({ servers: [node] }), private_text = "SERVER_SSH_PERSONAL=user@host\nOTHER=retained\n"
    writeFileSync(file, original); writeFileSync(env_file, private_text)
    let calls = 0
    const manage = async (...args: Parameters<typeof import("../../../../src/action/node/manage.ts").manage_command>): Promise<Managed_Status> => {
        calls++
        if (outcome === "failure") throw Error("Host operation failed")
        if (outcome === "role") { assert.equal(args[2], "update"); assert.deepEqual(args[4], ["repo"]); assert.equal(args[5], true) }
        else assert.equal(args[2], "disable")
        return { id: "personal", method: "script", branch: "staging", commit: "unknown", roles: outcome === "role" ? ["api"] : node.roles, version: "unknown", active: outcome === "role", disabled: outcome !== "role", available_mib: 0 }
    }
    try {
        await with_environment({ JAZU_ENV_FILE: env_file }, async () => {
            const operation = disable_command(root, { config_file: file, node_selected: true, node_target: "personal", ...(outcome === "unconfirmed" ? {} : { yes: true }) }, [node], outcome === "role" ? ["disable", "repo"] : ["disable"], manage)
            if (outcome === "unconfirmed" || outcome === "failure") { await assert.rejects(operation); assert.equal(readFileSync(file, "utf8"), original); assert.equal(readFileSync(env_file, "utf8"), private_text) }
            else { await operation; assert.deepEqual(JSON.parse(readFileSync(file, "utf8")).servers, outcome === "role" ? [{ ...node, roles: ["api"] }] : []); assert.equal(readFileSync(env_file, "utf8"), outcome === "role" ? private_text : "OTHER=retained\n") }
        })
        assert.equal(calls, outcome === "unconfirmed" ? 0 : 1)
    } finally { rmSync(root, { recursive: true, force: true }) }
})
