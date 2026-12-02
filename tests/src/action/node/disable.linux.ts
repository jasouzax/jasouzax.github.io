/* This proof may only run as root inside the explicitly disposable, unmounted Linux container. */
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, existsSync, writeFileSync, readFileSync, symlinkSync, unlinkSync, lstatSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { disable_service, disable_node } from "../../../../src/action/node/disable_host.ts"
import type { Command } from "../../../../src/action/node/update.ts"

export async function proof(): Promise<void> {
    if (process.platform !== "linux" || process.getuid?.() !== 0 || process.env.JAZU_DISPOSABLE_PROVISION_PROOF !== "1") throw Error("A disposable Linux proof container is required")
    const root = mkdtempSync(join(tmpdir(), "jazu-disable-proof-")), service = "jazu-proof-disable", active = `/var/service/${service}`, definition = `/etc/sv/${service}`
    assert(!existsSync(active)); assert(!existsSync(definition))
    const had_active = existsSync("/var/service")
    mkdirSync("/var/service", { recursive: true }); mkdirSync(definition, { recursive: true }); writeFileSync(join(definition, "run"), "retained service definition")
    mkdirSync(join(root, ".git")); writeFileSync(join(root, "state.db"), "retained owner data")
    let running = true, restart = "unless-stopped", fail = false
    const run: Command = async (file, args) => {
        if (file === "git") return ".git/jazu-update.lock"
        if (file === "sv") { if (args[0] === "down") { assert(lstatSync(active).isSymbolicLink()); running = false; return "" }; return running ? "run: node" : "down: node" }
        if (file === "unlink") { assert(!running); unlinkSync(args[0]); return "" }
        if (file === "docker") {
            if (args.includes("{{.HostConfig.RestartPolicy.Name}}")) return restart
            if (args[0] === "update") { restart = args[1].split("=")[1]; return "" }
            if (args[0] === "stop") { if (fail) throw Error("synthetic stop failure"); running = false; return "" }
            return String(running)
        }
        throw Error("Unexpected proof command")
    }
    const deployment = { method: "script" as const, directory: root, branch: "staging", init: "runit" as const, service }
    try {
        symlinkSync(definition, active)
        await disable_service(deployment, run, root)
        assert(!existsSync(active)); assert.equal(readFileSync(join(definition, "run"), "utf8"), "retained service definition")
        symlinkSync(root, active); running = true
        await assert.rejects(disable_service(deployment, run, root), /does not match/); assert(running); unlinkSync(active)
        const node = { id: "personal", roles: ["repo"], deployment: { method: "container" as const, directory: root, branch: "staging", container: "proof" } }
        fail = true
        await assert.rejects(disable_node(node, run), /synthetic stop failure/); assert.equal(restart, "unless-stopped"); assert(!existsSync(join(root, ".git/jazu-update.lock")))
        fail = false
        assert((await disable_node(node, run)).disabled); assert.equal(restart, "no"); assert(!running)
        assert.equal(readFileSync(join(root, "state.db"), "utf8"), "retained owner data")
        console.log(JSON.stringify({ runit_stopped_before_unlink: true, foreign_link_preserved: true, container_restart_policy_rollback: true, owner_data_preserved: true }))
    } finally {
        if (existsSync(active)) unlinkSync(active)
        rmSync(definition, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true })
        if (!had_active) rmSync("/var/service", { recursive: true })
    }
}
