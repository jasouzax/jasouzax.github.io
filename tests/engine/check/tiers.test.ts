import { test } from "node:test"
import assert from "node:assert/strict"
import { capability_report, tier_report } from "../../../engine/check/tiers.ts"
import { print_report } from "../../../src/step/report.ts"
import { parse_args } from "../../../src/action/operator/args.ts"
import { check_command } from "../../../src/action/test.ts"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

test("capabilities cover every supplied theme and JavaScript with deterministic source evidence", () => {
    const matches = capability_report(new Map([
        ["assets/themes/custom/fresh.css", "a:has(img){height:100dvh;color:color-mix(in srgb,red,blue)}"],
        ["assets/themes/other/fresh.css", "b:has(svg){color:red}"],
        ["assets/runtime/fresh.js", "WebAssembly.instantiate(bytes);window.showDirectoryPicker()"],
        ["authored.md", "OffscreenCanvas"],
    ]))
    const find = (name: string) => matches.find(item => item.feature.name === name)!
    assert.deepEqual(find(":has()").files, ["assets/themes/custom/fresh.css", "assets/themes/other/fresh.css"])
    assert.deepEqual(find("WebAssembly").files, ["assets/runtime/fresh.js"])
    assert.equal(find("directory picker").feature.firefox, false)
    assert(!matches.some(item => item.feature.name === "OffscreenCanvas"))
    assert(tier_report("a{height:100dvh}").some(line => line.includes("dynamic viewport units")))
    assert.deepEqual(capability_report(new Map([["literal.css", '/* :has(img) */a{content:":where(x) color-mix(red,blue)"}']])), [])
})

test("a fresh report uses current build artifacts instead of stale default-theme output", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-current-tiers-")), lines: string[] = [], previous = console.log
    try {
        mkdirSync(join(root, "dist/assets/themes/default"), { recursive: true })
        writeFileSync(join(root, "dist/assets/themes/default/stale.css"), "a:has(img){color:red}")
        console.log = (...values: unknown[]) => { lines.push(values.join(" ")) }
        await print_report(root, { report: "tiers" }, new Map([["assets/themes/current/new.css", "a{color:color-mix(in srgb,red,blue)}"]]))
        assert(lines.some(line => line.includes("color-mix()")))
        assert(lines.some(line => line.includes("assets/themes/current/new.css")))
        assert(!lines.some(line => line.includes(":has()") || line.includes("stale.css")))
    } finally { console.log = previous; rmSync(root, { recursive: true, force: true }) }
})

test("the report operand is parsed and invalid reports fail before reading a site", async () => {
    assert.deepEqual(parse_args(["check", "--report", "tiers", "--strict"]), { words: ["check"], flags: { report: "tiers", strict: true } })
    await assert.rejects(check_command("missing-site", { report: "unknown" }), /Unknown check report/)
})
