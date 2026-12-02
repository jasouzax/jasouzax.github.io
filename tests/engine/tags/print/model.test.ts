import { test } from "node:test"
import assert from "node:assert/strict"
import { parseHTML } from "linkedom"
import { parse_xml } from "../../../../shared/content/xml.ts"
import { load_config } from "../../../../shared/config.ts"
import { to_html } from "../../../../shared/vnode/vnode.tsx"
import { print_person } from "../../../../engine/tags/print/model.ts"
import { render_hero } from "../../../../engine/tags/hero.tsx"
import { render_rirekisho_body } from "../../../../engine/tags/print/rirekisho.tsx"
import type { site_model, page } from "../../../../engine/load/model.ts"
import type { expertise_model } from "../../../../engine/tags/expertise/model.ts"
import { new_diagnostics } from "../../../../shared/diag.ts"

const config = await load_config(process.cwd())
function fixture() {
    const roots = parse_xml('<page path="/" lang="en"><hero name="Published Name"><item print="true" link="mailto:public@example.test" text="Published email"/><item print="true" link="tel:123" text="Published phone"/><item print="true" icon="[location]" text="Published address"/><item link="mailto:unselected@example.test" text="UNSELECTED"/></hero><hero name="SECOND HERO"><item print="true" link="tel:456" text="SECOND CONTACT"/></hero></page><page path="/" lang="ja"><hero name="公開氏名"/></page><page path="/cv" lang="en" print="resume"><hero name="PAGE TITLE"/></page>', 'print.xml')
    const pages = roots.map(node => ({ node, path: node.attrs.path, lang: node.attrs.lang, file: node.file, name: node.attrs.name ?? "", info: "", icon: "", noindex: false, rank: null }))
    const model = { config, pages, prints: parse_xml('<print name="resume" layout="resume"/>', 'print.xml'), diag: new_diagnostics(), build_date: new Date('2026-12-03') } as site_model
    return { model, page: pages[2] }
}

test("every resume uses only the first landing hero and its explicitly selected contacts", () => {
    const { model, page } = fixture()
    assert.deepEqual(print_person(model, page).attrs, { name: "Published Name", photo: "", email: "Published email", phone: "Published phone", address: "Published address" })
    assert.deepEqual(print_person(model, { ...page, lang: "ja" }).attrs, { name: "公開氏名", photo: "" })
    assert.deepEqual(print_person(model, { ...page, lang: "fr" }).attrs, print_person(model, page).attrs)
    const { document } = parseHTML(to_html(render_hero({ model, page, lang: "en", expertise: null }, page.node.children[0])))
    const resume = document.querySelector('.landing_resume')!
    assert.equal(resume.querySelector('.resume_name')?.textContent, "Published Name")
    assert(!/UNSELECTED|SECOND|PAGE TITLE/.test(resume.textContent!))
    assert.equal(resume.querySelectorAll('.resume_contact').length, 3)
})

test("Japanese sheets leave unpublished identity fields blank and never embed a birth date or photo", () => {
    const { model, page } = fixture(), person = print_person(model, page)
    const { document } = parseHTML(to_html(render_rirekisho_body({ model, page, lang: "en", expertise: null }, { bars: [] } as unknown as expertise_model, person)))
    const saved = JSON.parse(document.querySelector('[data-rireki]')!.getAttribute('data-rireki')!)
    assert.equal(saved.name, 'Published Name'); assert.equal(saved.email, 'Published email')
    for (const key of ['kana','gender','postal','mobile','contact_address','contact_phone','photo','dependents','spouse','spouse_support']) assert.equal(saved[key], '', key)
    assert.equal(saved.birth, null)
    assert.match(saved.labels.rireki_age, /\{age\}/, "the initially blank form carries the translated label for a later local birth date")
    assert.equal(document.querySelector('[data-print-age]'), null)
    assert.equal(document.querySelector('image'), null)
    model.pages = []
    assert.deepEqual(print_person(model, page).attrs, { name: '', photo: '' })
})
