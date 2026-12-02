/* Test action and content checks for the local JAZU codebase. */
import { check_links, check_media, check_page_rules, check_seo } from "../../engine/check/check.ts"
import { show, run_build } from "./make.ts"
import { print_report } from "../step/report.ts"
import type { flags } from "../cli/config.ts"
import type { Action_Request } from "../cli/parse.ts"
import { run_npm } from "../cli/process.ts"
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { components_command } from "./test/components.ts"

export function require_codebase(root: string): void {
    let package_name = ""
    try { package_name = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).name } catch {}
    if (package_name !== "jazu" || !existsSync(join(root, "src/main.ts")) || !existsSync(join(root, "COMPONENTS.md")) || !existsSync(join(root, "tests")) || !statSync(join(root, "tests")).isDirectory()) throw new Error("test must run from the JAZU codebase; this working directory has nothing to test")
}
export async function test_command(root: string, request: Action_Request, flags: flags): Promise<void> {
    require_codebase(root)
    const category = request.modifiers[0]
    if (category === "components") { components_command(root, request.operands[0]); return }
    if (category === "ts") return run_npm(["run", "types"], root)
    if (category === "icon") { await (await import("../tools/icons.ts")).icons_audit(root, flags); return }
    if (category === "engine" || category === "content") await run_npm(["run", `test:${category}`], root)
    else { await run_npm(["run", "types"], root); await run_npm(["test"], root) }
    if (category !== "engine") await check_command(root, flags)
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
