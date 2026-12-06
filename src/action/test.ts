/* Test action and content checks for the local JAZU codebase. */
import { check_links, check_media, check_page_rules, check_seo } from "../../engine/check/check.ts"
import { show, run_build } from "./make.ts"
import { print_report } from "../step/report.ts"
import type { flags } from "../cli/config.ts"
import type { Action_Request } from "../cli/parse.ts"
import { require_source } from "../cli/source.ts"
import { operator_arguments, run_helper, run_node, run_program } from "./operator.ts"
import { existsSync, readFileSync, statSync, globSync } from "node:fs"
import { join } from "node:path"
import { components_command } from "./test/components.ts"

export function require_codebase(root: string): void {
    let package_name = ""
    try { package_name = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name } catch {}
    if (package_name !== "jazu" || !existsSync(join(root, "src/main.ts")) || !existsSync(join(root, "COMPONENTS.md")) || !existsSync(join(root, "tests")) || !statSync(join(root, "tests")).isDirectory()) throw new Error("test must run from the JAZU codebase; this working directory has nothing to test")
}
export async function test_command(root: string, request: Action_Request, flags: flags): Promise<void> {
    require_source("test")
    const parsed = operator_arguments(request, flags)
    root = parsed.root; flags = parsed.flags
    const category = request.modifiers[0]
    if (category === "check") return check_command(root, flags)
    if (category === "artifacts") { (await import("./test/artifacts.ts")).build_packages({ check_only: true, root }); return }
    if (category === "icon") { await (await import("./operator/icons.ts")).icons_audit(root, flags); return }
    if (category === "graph") return (await import("./operator/graph.ts")).graph_command(root, flags)
    if (category === "compare") return run_helper("src/action/operator/compare_css.ts", [...request.operands, ...(request.args ?? [])], root)
    if (category === "terraform") {
        await run_program("terraform", ["-chdir=cloud/infra", "init", "-backend=false"], root)
        return run_program("terraform", ["-chdir=cloud/infra", "validate"], root)
    }
    require_codebase(root)
    if (category === "components") { components_command(root, request.operands[0]); return }
    if (category === "ts") return run_helper("node_modules/typescript/bin/tsc", ["--noEmit"], root)
    if (category === "executable") return run_node(["--test", "--test-concurrency=1", "tests/src/gui/smoke.ts", "tests/src/gui/browser.smoke.ts", "tests/shared/host/conpty.smoke.ts"], root)
    if (category === "browser") {
        const name = request.operands[0] ?? "desk"
        if (!/^[a-z][a-z_]*$/.test(name) || !existsSync(join(root, `tests/${name}_browser.config.ts`))) throw new Error("Unknown browser suite; use the name of a tests/*_browser.config.ts file")
        if (name === "work") await run_build(root, flags, false)
        return run_helper("node_modules/@playwright/test/cli.js", ["test", "--config", `tests/${name}_browser.config.ts`, ...(request.args ?? [])], root)
    }
    if (!category) await run_helper("node_modules/typescript/bin/tsc", ["--noEmit"], root)
    const worker = "tests/desk/kernel/worker.test.ts"
    const selected = request.args?.length ? request.args : category === "engine" || category === "content" ? [`tests/${category}/**/*.test.ts`] : globSync("tests/**/*.test.ts", { cwd: root }).filter(file => file.replaceAll("\\", "/") !== worker)
    await run_node(["--test", "--test-concurrency=2", ...selected], root)
    if (!request.args?.length && (!category || category === "unit")) await run_node(["--test", "--test-concurrency=1", worker], root)
    if (category !== "engine" && category !== "unit") await check_command(root, flags)
    if (!category) components_command(root)
}

export async function check_command(root: string, flags: flags): Promise<void> {
    if (flags.report && flags.report !== true && flags.report !== "tiers" && flags.report !== "motion") throw Error("Unknown check report; choose --report tiers or --report motion")
    const result = await run_build(root, flags, true)
    check_links(result.model)
    check_media(result.model)
    check_page_rules(result.model)
    check_seo(result.model)
    show(result)
    for (const error of result.diag.errors) console.error(`error: ${error}`)
    if (flags.report) await print_report(root, flags, result.report_files)
    if (result.diag.errors.length > 0 || (flags.strict && result.diag.warnings.length > 0)) process.exitCode = 1
    else console.log(`ok: ${result.pages} pages, ${result.diag.warnings.length} warnings`)
    return
}
