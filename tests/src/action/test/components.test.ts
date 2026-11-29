/* Synthetic documents and real isolated Git histories verify CDD enforcement without rewriting the owner's board. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { execFileSync } from "node:child_process"
import { check_components, check_component_history, normalized_vision } from "../../../../src/action/test/components.ts"

const document = '# Components\n- [/] Source `{codebase}/src` - Achieves `obj:/goal`.\n    - [*] Feature `cmp:/feature` - A feature.\n        > Adjust this feature.\n- [?] Goal `obj:/goal` - A goal.\n'
function fixture() {
    const root = mkdtempSync(join(tmpdir(), "jazu-components-"))
    mkdirSync(join(root, "src"))
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"] }).trim()
    const put = (text: string) => writeFileSync(join(root, "COMPONENTS.md"), text)
    const commit = (subject: string) => { git("add", "."); git("commit", "-m", subject); return git("rev-parse", "HEAD") }
    return { root, git, put, commit, close: () => rmSync(root, { recursive: true, force: true }) }
}
test("hierarchy, references, notes and unstarted paths follow CDD rules", () => {
    const f = fixture()
    try {
        assert.deepEqual(check_components(document, f.root), [])
        assert(check_components(document.replace("[/] Source", "[?] Source"), f.root).some(issue => issue.message.includes("unfinished descendants")))
        assert(check_components(document.replace("[/] Source", "[x] Source"), f.root).some(issue => issue.message.includes("owner must resolve")))
        assert(check_components(document.replace("        > Adjust this feature.\n", ""), f.root).some(issue => issue.message.includes("requires a blockquote")))
        assert(check_components(document.replace("[*] Feature", "[?] Feature"), f.root).some(issue => issue.message.includes("Blockquotes are allowed")))
        assert(check_components(document + '- [ ] Future `{codebase}/missing.ts` - Not started.\n', f.root).length === 0)
        assert(check_components(document + '- [?] Missing `{codebase}/missing.ts` - Implemented.\n', f.root).some(issue => issue.message.includes("Missing codebase path")))
        assert(check_components(document + '- [ ] Duplicate `cmp:/feature` - Another.\n', f.root).some(issue => issue.message.includes("Duplicate URI")))
        assert(check_components(document.replace("`obj:/goal`.", "`obj:/missing`."), f.root).some(issue => issue.message.includes("Unresolved reference")))
        assert(check_components(document + '\nParagraph refers to `cmp:/unknown`.\n', f.root).some(issue => issue.message.includes("cmp:/unknown")))
        assert.equal(normalized_vision(document), normalized_vision(document.replace("[*] Feature", "[?] Feature").replace("        > Adjust this feature.\n", "")))
    } finally { f.close() }
})
test("Git rules distinguish vision commits from implementation notes and owner acceptance", () => {
    const f = fixture()
    try {
        f.git("init", "-b", "staging"); f.git("config", "user.name", "Synthetic Agent"); f.git("config", "user.email", "agent@example.com")
        f.put(document); const baseline = f.commit("chore: initialize fixture")
        f.put(document.replace("[*] Feature", "[?] Feature").replace("        > Adjust this feature.\n", "")); f.commit("fix(feature): implement requested behavior")
        assert.deepEqual(check_component_history(f.root, baseline, "owner@example.com"), [])
        f.put(document.replace("A feature.", "A different feature.")); const bad = f.commit("fix(feature): silently change the vision")
        assert(check_component_history(f.root, undefined, "owner@example.com").some(issue => issue.message.includes("vision change requires")))
        f.put(document); f.commit("docs(components): restore the feature vision")
        assert.deepEqual(check_component_history(f.root, undefined, "owner@example.com"), [])
        f.put(document.replace("A feature.", "A different feature.")); writeFileSync(join(f.root, "unrelated.ts"), "export {}\n"); f.commit("docs(components): change feature with unrelated code")
        assert(check_component_history(f.root, undefined, "owner@example.com").some(issue => issue.message.includes("touch only COMPONENTS.md")))
        f.put(document.replace("[*] Feature", "[x] Feature").replace("        > Adjust this feature.\n", "")); f.commit("fix(feature): claim acceptance")
        assert(check_component_history(f.root, undefined, "owner@example.com").some(issue => issue.message.includes("Only owner.email")))
        f.git("config", "user.email", "owner@example.com"); f.put(document); f.commit("fix(feature): request another review")
        f.put(document.replace("[*] Feature", "[x] Feature").replace("        > Adjust this feature.\n", "")); f.commit("test(feature): accept behavior")
        assert.deepEqual(check_component_history(f.root, undefined, "owner@example.com"), [])
        assert(check_component_history(f.root, bad, "owner@example.com").some(issue => issue.message.includes("touch only COMPONENTS.md")))
        assert.deepEqual(check_component_history(f.root, f.git("rev-parse", "HEAD"), "owner@example.com"), [])
    } finally { f.close() }
})
test("merge commits preserve reviewed vision commits and inherited acceptance marks", () => {
    const f = fixture()
    try {
        f.git("init", "-b", "staging"); f.git("config", "user.name", "Synthetic Agent"); f.git("config", "user.email", "agent@example.com")
        f.put(document); const baseline = f.commit("chore: initialize fixture")
        f.git("switch", "-c", "feat/example"); f.put(document.replace("A feature.", "A changed feature.")); f.commit("docs(components): change the feature vision")
        f.put(document.replace("A feature.", "A changed feature.").replace("[*] Feature", "[?] Feature").replace("        > Adjust this feature.\n", "")); f.commit("feat(feature): implement the changed behavior")
        f.git("switch", "staging"); f.git("merge", "--no-ff", "feat/example", "-m", "feat(feature): merge implementation")
        assert.deepEqual(check_component_history(f.root, baseline, "owner@example.com"), [])
    } finally { f.close() }
})
