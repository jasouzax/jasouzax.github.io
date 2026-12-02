/* Report the current check build, or an explicitly requested existing generated output. */
import { join } from "node:path"
import { existsSync, readFileSync } from "node:fs"
import { capability_report } from "../../engine/check/tiers.ts"
import { motion_report } from "../../engine/check/motion.ts"
import { output_directory, output_file } from "../../shared/paths.ts"
import type { flags } from "../cli/config.ts"

export async function print_report(root: string, flags: flags, current?: ReadonlyMap<string, string | Uint8Array>): Promise<void> {
    if (flags.report !== true && flags.report !== "tiers" && flags.report !== "motion") throw Error("Unknown check report; choose --report tiers or --report motion")
    let files = current
    if (!files) {
        const out = output_directory(root, String(flags.out ?? "dist")), manifest = join(out, ".jazu_output.json")
        if (!existsSync(manifest)) throw Error("No generated output is available for the capability report")
        const names: string[] = JSON.parse(readFileSync(manifest, "utf8"))
        files = new Map(names.filter(name => /\.(?:css|js|mjs)$/i.test(name)).map(name => [name, readFileSync(output_file(out, name))]))
    }
    if (flags.report === "motion") {
        const rows = motion_report(files)
        console.log("Motion properties: every stylesheet in the current build, including the inline skeleton")
        console.log("Transform/opacity candidates require browser profiling; discrete state changes are listed separately. Dynamic values cannot be proved statically.")
        for (const category of ["compositor candidate", "layout", "paint", "discrete state", "dynamic/unresolved"] as const) console.log(`  ${category}: ${rows.filter(row => row.category === category).length}`)
        for (const row of rows) console.log(`  ${row.file}:${row.line} ${row.kind} ${row.selector} -> ${row.property} [${row.category}] (${row.value})`)
        return
    }
    console.log("Browser capability tiers: CSS and JavaScript in the current build")
    console.log("Tier 0: native documents; tier 1: baseline CSS; tier 2: enhanced CSS; tier 3: JavaScript applications.")
    console.log("Feature availability from MDN browser-compat-data, verified 2026-12-03; fallbacks remain feature-specific.")
    const matches = capability_report(files), version = (value: number | false) => value === false ? "unsupported" : String(value)
    for (const { feature, files: sources } of matches) {
        console.log(`  ${feature.name} [tier ${feature.tier}, ${feature.kind}]: Chrome ${version(feature.chrome)}, Firefox ${version(feature.firefox)}, Safari ${version(feature.safari)}`)
        console.log(`    Files: ${sources.slice(0, 5).join(", ")}${sources.length > 5 ? ` (+${sources.length - 5} more)` : ""}`)
        console.log(`    Fallback: ${feature.fallback}`)
        console.log(`    Source: ${feature.source}`)
    }
    if (!matches.length) console.log("  No catalogued capability features were detected.")
}
