import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { load_config } from "../../../shared/config.ts"
import { new_diagnostics } from "../../../shared/diag.ts"
import { load_site } from "../../../engine/load/model.ts"
import { dependency_graph } from "../../../engine/build/graph.ts"

test("the report distinguishes localized inputs, default theme documents and alternate theme assets", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-incremental-graph-"))
    try {
        mkdirSync(join(root, "content"))
        writeFileSync(join(root, "config.json"), JSON.stringify({ languages: { en: {}, ja: {} }, default_language: "en", default_theme: "basic", themes: ["basic", "alternate"] }))
        writeFileSync(join(root, "content/pages.xml"), '<page path="/" name="Home" info="English fallback"/><page path="/" name="ホーム" lang="ja" info="Japanese fallback"/><page path="/notes" name="Notes" lang="ja"/><theme name="basic"/><theme name="alternate"/>')
        const model = load_site(root, await load_config(root), new_diagnostics(), new Date("2026-12-03"))
        const graph = dependency_graph(model), edge = (from: string, to: string) => graph.edges.some(([source, target]) => source === from && target === to)
        assert(edge("language:en", "page:ja:/notes"), "default language provides missing translations")
        assert(edge("language:ja", "page:ja:/notes"))
        assert(!edge("language:ja", "page:en:/"))
        assert(edge("theme:basic", "page:ja:/notes"))
        assert(!edge("theme:alternate", "page:ja:/notes"))
        assert(edge("theme:alternate", "asset:assets/themes/manifest.json"))
        assert(edge("page:ja:/", "page:ja:/notes"), "home text supplies missing SEO descriptions")
        assert(graph.edges.every(edge => edge.every(node => graph.nodes.includes(node))))
        model.pages.reverse(); model.themes.reverse()
        assert.deepEqual(dependency_graph(model), graph, "model traversal order does not create a spurious graph change")
    } finally { rmSync(root, { recursive: true, force: true }) }
})
