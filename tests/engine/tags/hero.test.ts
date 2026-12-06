/* Mixed hero bodies preserve reading order across parsing and the persisted source cache. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { parse_xml } from "../../../shared/content/xml.ts"
import { validate_roots } from "../../../shared/content/schema.ts"
import { new_diagnostics } from "../../../shared/diag.ts"
import { to_html, serialize, deserialize } from "../../../shared/vnode/vnode.tsx"
import { hero_body } from "../../../engine/tags/hero.tsx"
import { Source_Manifest } from "../../../engine/load/manifest.ts"

const source = '<page path="/" name="Privacy"><hero name="Privacy" info>This is the <b>new</b> privacy page.<p>Keep <em>all</em> words &amp; punctuation.</p><action text="Home" link="/"/></hero></page>'
test("hero text and inline markup retain source order while actions remain separate", () => {
    const roots = parse_xml(source, "hero.xml"), diag = new_diagnostics()
    validate_roots(roots, diag); assert.deepEqual(diag.errors, [])
    const body = hero_body(roots[0].children[0])
    assert.equal(to_html(body), 'This is the <b>new</b> privacy page.<p>Keep <em>all</em> words &amp; punctuation.</p>')
    assert.equal(to_html(deserialize(serialize(body))), to_html(body))
})
test("hero body markup rejects executable content and unsafe attributes/links", () => {
    for (const body of ['<script>alert(1)</script>', '<b onclick="alert(1)">No</b>', '<a href="javascript:alert(1)">No</a>', '<a href="java&#10;script:alert(1)">No</a>', '<p><action text="Nested"/></p>']) {
        const roots = parse_xml(`<page path="/" name="Privacy"><hero info>${body}</hero></page>`, "hero.xml"), diag = new_diagnostics()
        validate_roots(roots, diag); assert(diag.errors.length, body)
        assert.doesNotMatch(to_html(hero_body(roots[0].children[0])), /<script|onclick=|href="java/)
    }
})
test("cached hero bodies retain the exact same mixed content", t => {
    const root = mkdtempSync(join(tmpdir(), "jazu-hero-body-")), file = join(root, "content/page.xml")
    t.after(() => rmSync(root, { recursive: true, force: true })); mkdirSync(join(root, "content")); writeFileSync(file, source)
    const first = new Source_Manifest(root), before = to_html(hero_body(first.xml(file)[0].children[0])); first.save()
    const next = new Source_Manifest(root), after = to_html(hero_body(next.xml(file)[0].children[0]))
    assert.equal(after, before); assert.equal(next.stats.reused, 1)
})
