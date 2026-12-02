/* Revision decisions are fail-closed and the real staging path never writes secrets into public tfvars. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolve_config } from "../../../../shared/config.ts"
import type { build_result } from "../../../../engine/build/build.ts"
import { deployment_decision, deployed_stamps, infra_revision } from "../../../../src/action/cloud/revision.ts"
import { deploy } from "../../../../src/action/cloud/deploy.ts"

test("revision decisions skip equal/older infrastructure, permit explicit force and compare Pages independently", () => {
    assert.deepEqual(deployment_decision(10, 20, 100, 90), { revision: 10, deployed: 20, apply: false, publish: true })
    assert.equal(deployment_decision(20, 20, 90, 100).apply, false)
    assert.equal(deployment_decision(21, 20, 90, 100).apply, true)
    assert.equal(deployment_decision(10, 20, 90, 100, true).apply, true)
    assert.throws(() => deployment_decision(1, NaN, 0, 0), /Invalid/)
})
test("deployed stamps use authenticated read-only metadata; inaccessible or malformed metadata cannot mean first run", async () => {
    const config = resolve_config({ base_url: "https://example.com" }), env = { CLOUDFLARE_ACCOUNT_ID: "a".repeat(32), CLOUDFLARE_API_TOKEN: "synthetic-token" }
    const request = (async (input: any, init: any) => {
        assert.equal(init.headers.authorization, "Bearer synthetic-token"); assert.equal(init.redirect, "error"); assert.equal(init.method, undefined)
        return Response.json({ success: true, result: String(input).endsWith("/settings") ? { bindings: [{ name: "INFRA_REVISION", text: "20" }] } : { latest_deployment: { created_on: "2026-01-01T00:00:00Z" } } })
    }) as typeof fetch
    assert.deepEqual(await deployed_stamps(config, env, request), { revision: 20, published: Date.parse("2026-01-01T00:00:00Z") })
    assert.deepEqual(await deployed_stamps(config, env, async () => new Response(null, { status: 404 })), { revision: 0, published: 0 })
    await assert.rejects(deployed_stamps(config, env, async () => new Response(null, { status: 403 })), /no infrastructure was changed/)
    await assert.rejects(deployed_stamps(config, env, async () => Response.json({ success: true, result: { bindings: [{ name: "INFRA_REVISION", text: "invalid" }] } })), /Invalid deployed/)
})
test("cloud plan invokes init and plan only; apply follows a successful plan and Pages can publish without an infra apply", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-cloud-action-")), out = join(root, "dist"), saved = { ...process.env }
    try {
        mkdirSync(out); writeFileSync(join(out, "index.html"), "fixture"); writeFileSync(join(out, ".jazu_output.json"), '["index.html"]')
        mkdirSync(join(root, ".cache/cloud/source/cloud/infra"), { recursive: true })
        writeFileSync(join(root, ".cache/cloud/source/cloud/infra/retired.tf"), "old public schema")
        writeFileSync(join(root, ".cache/cloud/source/cloud/infra/terraform.tfstate"), "synthetic-state")
        writeFileSync(join(root, ".cache/cloud/source/CODE.json"), '["cloud/infra/retired.tf"]')
        writeFileSync(join(root, "package.json"), '{"jazu_build":{"infra_revision":42}}'); assert.equal(infra_revision(root), 42)
        const result = { model: { config: resolve_config({ base_url: "https://example.com", servers: [{ id: "home", roles: ["repo", "api"] }, { id: "api", roles: ["api"] }] }), objects: [] } } as unknown as build_result
        process.env.CLOUDFLARE_API_TOKEN = "synthetic-token-never-in-tfvars"; process.env.JAZU_ENV_SCOPED = "1"
        const calls: string[] = [], execute = (_root: string, command: string, args: string[]) => {
            assert.equal(command, "terraform"); assert(args[0].startsWith(`-chdir=${join(root, ".cache/cloud/source/cloud/infra")}`)); calls.push(args[1])
            const vars = args.find(arg => arg.startsWith("-var-file="))
            if (vars) { const text = readFileSync(vars.slice(10), "utf8"); assert(!text.includes(process.env.CLOUDFLARE_API_TOKEN!)); const parsed = JSON.parse(text); assert.deepEqual(parsed.migration_runner, [process.execPath]); assert.deepEqual(parsed.nodes, { home: { port: 8788 }, api: { port: 8790 } }) }
            if (args[1] === "output") return "{}"
        }
        const publish = () => { calls.push("pages") }
        const repositories = async () => { calls.push("repositories"); return { written: 0, pruned: 0, changed: false } }
        const decision = deployment_decision(42, 0, 2, 1)
        await deploy(root, out, result, "all", false, { plan: true, decision, execute, publish, repositories }); assert.deepEqual(calls, ["init", "plan"])
        assert.equal(readFileSync(join(root, ".cache/cloud/source/cloud/infra/terraform.tfstate"), "utf8"), "synthetic-state")
        assert(!existsSync(join(root, ".cache/cloud/source/cloud/infra/retired.tf")))
        calls.length = 0; await deploy(root, out, result, "all", false, { decision, execute, publish, repositories }); assert.deepEqual(calls, ["init", "plan", "apply", "output", "repositories", "pages"])
        calls.length = 0; await deploy(root, out, result, "all", false, { decision: deployment_decision(42, 43, 2, 1), execute, publish, repositories }); assert.deepEqual(calls, ["repositories", "pages"])
        calls.length = 0; await deploy(root, out, result, "all", false, { decision: deployment_decision(42, 43, 1, 2), execute, publish, repositories }); assert.deepEqual(calls, ["repositories"], "source metadata can change without changing rendered Pages bytes")
        calls.length = 0
        await assert.rejects(deploy(root, out, result, "all", false, { decision, execute: (_root, _command, args) => { calls.push(args[1]); if (args[1] === "plan") throw new Error("plan rejected") }, publish }), /plan rejected/)
        assert.deepEqual(calls, ["init", "plan"])
    } finally { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); rmSync(root, { recursive: true, force: true }) }
})
