import { test } from "node:test"
import assert from "node:assert/strict"
import { expand_desks } from "../../../engine/load/desks.ts"
import type { site_model, page } from "../../../engine/load/model.ts"
test("generated desks expose executable conversions and genuine language runtimes only", () => {
    const base: page = { path: "/desk", lang: "en", name: "Desk", info: "", rank: null, noindex: false, icon: "", file: "content/desk.xml", node: { tag: "page", attrs: {}, children: [], text: "", file: "content/desk.xml", line: 1, parent: null } }
    const model = { pages: [base] } as site_model
    expand_desks(model)
    const paths = new Set(model.pages.map(page => page.path))
    for (const path of ["mp4-to-mp3", "gif-to-webm", "csv-to-tsv", "image-editor", "video-compress", "pdf-merge", "network", "python", "c"]) assert.ok(paths.has(`/desk/${path}`), path)
    for (const path of ["rust", "perl", "java", "docx-to-pdf", "mp3-to-mp4"]) assert.equal(paths.has(`/desk/${path}`), false, path)
    const count = model.pages.length; expand_desks(model); assert.equal(model.pages.length, count)
    assert.equal(model.pages.find(page => page.path === "/desk/pdf-merge")!.node.children[0].children.length, 3)
    assert.equal(model.pages.find(page => page.path === "/desk/image-compress")!.node.children[0].children[1].attrs.type, "image/webp")
})
