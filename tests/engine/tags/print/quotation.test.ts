import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { parseHTML } from "linkedom"
import { load_config } from "../../../../shared/config.ts"
import { new_diagnostics } from "../../../../shared/diag.ts"
import { load_site } from "../../../../engine/load/model.ts"
import { render_quotation } from "../../../../engine/tags/print/quotation.tsx"
import { quotation_print_css } from "../../../../engine/style/print/quotation.ts"
import { to_html, serialize, deserialize } from "../../../../shared/vnode/vnode.tsx"
import { dependency_graph, page_hash } from "../../../../engine/build/graph.ts"

test("quotations project only published landing identity and leave every commercial field blank", async () => {
    const root = mkdtempSync(join(tmpdir(), "jazu-quotation-"))
    try {
        mkdirSync(join(root, "content"))
        writeFileSync(join(root, "content/pages.xml"), '<page path="/" name="Home"><hero name="Published owner"><item text="published@example.net" print="true"/><item text="UNPUBLISHED CONTACT"/></hero><hero name="SECOND HERO MUST NOT LEAK"/></page><page path="/offer" name="Authored service" print="quotation"><hero name="PAGE HERO MUST NOT REPLACE OWNER"/></page><page path="/offer" name="翻訳サービス" lang="ja" print="quotation"/><print name="quotation" lang="*" layout="quotation"/>')
        const model = load_site(root, await load_config(process.cwd()), new_diagnostics(), new Date("2026-12-03"), "production")
        const page = model.pages.find(page => page.path === "/offer" && page.lang === "en")!
        const ctx = { model, page, lang: "en", expertise: null }
        const tree = render_quotation(ctx), html = to_html(tree)
        assert.equal(to_html(deserialize(serialize(tree))), html)
        const { document } = parseHTML(html)
        assert.equal(document.querySelector("h1")?.textContent, "Quotation")
        assert(html.includes("Published owner") && html.includes("published@example.net") && html.includes("Authored service"))
        assert(!/UNPUBLISHED|SECOND HERO|PAGE HERO/.test(html))
        const fields = [...document.querySelectorAll('[role="textbox"]')]
        assert.equal(fields.length, 33)
        assert(fields.every(field => field.textContent === "" && field.getAttribute("contenteditable") === "plaintext-only" && field.hasAttribute("aria-label")))
        assert.equal(document.querySelectorAll("tbody tr").length, 6)
        assert(dependency_graph(model).edges.some(([source, target]) => source === "page:en:/" && target === "page:en:/offer"))
        const hash = page_hash(model, page, "shared", "expertise")
        model.pages.find(page => page.path === "/" && page.lang === "en")!.node.children[0].attrs.name = "Updated published owner"
        assert.notEqual(page_hash(model, page, "shared", "expertise"), hash)
        const japanese = model.pages.find(page => page.path === "/offer" && page.lang === "ja")!
        assert(to_html(render_quotation({ ...ctx, page: japanese, lang: "ja" })).includes("見積書"))
        assert.equal(render_quotation({ ...ctx, page: { ...page, node: { ...page.node, attrs: { ...page.node.attrs, print: "" } } } }), null)
        assert.equal(render_quotation({ ...ctx, page: { ...page, node: { ...page.node, attrs: { ...page.node.attrs, private: "true" } } } }), null)
    } finally { rmSync(root, { recursive: true, force: true }) }
})

test("quotation paper sizes cannot inject CSS and arbitrary author overrides follow the built-in rules", () => {
    assert.match(quotation_print_css("letter"), /size: letter;/)
    assert.match(quotation_print_css("A5"), /size: A5;/)
    assert.match(quotation_print_css("x;}body{display:none"), /size: A4;/)
    assert(!quotation_print_css("x;}body{display:none").includes("x;}"))
})
