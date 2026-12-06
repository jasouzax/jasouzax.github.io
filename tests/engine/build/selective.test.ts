import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { build_site } from "../../../engine/build/build.ts"
import { dependency_graph } from "../../../engine/build/graph.ts"

test("locale changes, alternate theme assets and repository heads invalidate only their document consumers", { timeout: 120000 }, async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-selective-build-"))
    const put = (name: string, text: string) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text) }
    const config = { base_url: "https://example.com", languages: { en: { loading: "Loading" }, ja: { loading: "読み込み中" } }, default_language: "en", themes: ["basic", "alternate"], default_theme: "basic" }
    let commit = "a".repeat(40)
    const build = () => build_site({ root, out: join(root, "dist"), mode: "production", force: false, build_date: new Date("2026-12-03"), only_check: false, repository_snapshots: () => ({ alpha: { branches: { staging: commit } } }) })
    try {
        put("config.json", JSON.stringify(config))
        put("content/pages.xml", '<page path="/" name="Home" lang="en"><hero name="Home"/></page><page path="/" name="ホーム" lang="ja"><hero name="ホーム"/></page><page path="/other" name="Other" lang="en"><hero name="Other"/></page><page path="/other" name="その他" lang="ja"><hero name="その他"/></page>')
        put("content/projects.xml", '<project id="alpha" name="Alpha" date="2026" repo="git.example/alpha"/>')
        put("content/themes/basic.xml", '<theme name="basic"><style>body{color:black}</style></theme>')
        put("content/themes/alternate.xml", '<theme name="alternate"><style>body{color:blue}</style></theme>')
        const first = await build(), unchanged = await build()
        assert.equal(unchanged.skipped, first.pages)
        const english = readFileSync(join(root, "dist/index.html"), "utf8")
        config.languages.ja.loading = "新しい読み込み表示"; put("config.json", JSON.stringify(config))
        const localized = await build()
        assert.equal(localized.skipped, first.pages - first.model.pages.filter(page => page.lang === "ja").length)
        assert.equal(readFileSync(join(root, "dist/index.html"), "utf8"), english)
        assert.match(readFileSync(join(root, "dist/ja/index.html"), "utf8"), /新しい読み込み表示/)
        put("content/themes/alternate.xml", '<theme name="alternate"><style>body{color:purple}</style></theme>')
        const themed = await build()
        assert.equal(themed.skipped, first.pages)
        assert(themed.written.includes("assets/themes/manifest.json"))
        commit = "b".repeat(40)
        const repository = await build()
        assert.equal(repository.skipped, first.pages - 1)
        assert(dependency_graph(repository.model).edges.some(([source, target]) => source === "repository:alpha" && target === "page:en:/projects/alpha"))
        const manifest = JSON.parse(readFileSync(join(root, ".cache/sources.json"), "utf8"))
        assert.equal(manifest.repositories.alpha.branches.staging, commit)
        put("content/themes/basic.xml", '<theme name="basic"><style>body{color:green}</style></theme>')
        const shared = await build()
        assert.equal(shared.skipped, 0, "the default stylesheet remains a dependency of every document")
    } finally { rmSync(root, { recursive: true, force: true }) }
})
