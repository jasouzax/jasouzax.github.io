import { test } from "node:test"
import assert from "node:assert/strict"
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, dirname } from "node:path"
import { load_site } from "../../../engine/load/model.ts"
import { load_config } from "../../../shared/config.ts"
import { new_diagnostics } from "../../../shared/diag.ts"
import { document_references } from "../../../engine/load/resources/references.ts"
import { page_hash, dependency_graph } from "../../../engine/build/graph.ts"

function fixture() {
    const root = mkdtempSync(join(tmpdir(), "jazu-resource-graph-"))
    const put = (name: string, text: string) => { mkdirSync(dirname(join(root, name)), { recursive: true }); writeFileSync(join(root, name), text) }
    put("config.json", JSON.stringify({ base_url: "https://example.com", languages: { en: {} }, default_language: "en" }))
    put("content/pages.xml", '<page path="/" name="Home"><desk><window path="articles/main.md" type="text/markdown"/></desk></page>')
    const load = async () => load_site(root, await load_config(root), new_diagnostics(), new Date("2026-12-03"))
    return { root, put, load, close: () => rmSync(root, { recursive: true, force: true }) }
}

test("Markdown, HTML, srcset and CSS discover nested dependencies while cycles terminate", async () => {
    const f = fixture()
    try {
        f.put("content/articles/main.md", '[Next](nested/next.html#section)\n\n![Figure](./figure%20one.png?size=2)\n\n[Home](/)\n\n`![ignored](secret.png)`')
        f.put("content/articles/figure one.png", "figure")
        f.put("content/articles/nested/next.html", '<link rel="stylesheet" href="../style.css"><img srcset="../small.png 1x, ../large.png 2x"><a href="../main.md">back</a>')
        f.put("content/articles/style.css", '@import "extra.css";a{background:url("./tile.png");content:"url(ignored.png)"}')
        f.put("content/articles/extra.css", 'b{background:url(tile.png)}')
        for (const name of ["tile.png", "small.png", "large.png"]) f.put("content/articles/" + name, name)
        const model = await f.load()
        assert.deepEqual(model.diag.errors, []); assert.deepEqual(model.diag.warnings, [])
        for (const name of ["main.md", "figure one.png", "nested/next.html", "style.css", "extra.css", "tile.png", "small.png", "large.png"]) assert(model.resources.has("/srv/pages/home/" + name), name)
        assert(![...model.resources].some(([name]) => /secret|ignored/.test(name)))
        assert(dependency_graph(model).edges.some(([source, target]) => source === "source:content/articles/tile.png" && target === "page:en:/"))
        const before = page_hash(model, model.pages[0], "unchanged shared inputs", "")
        f.put("content/articles/tile.png", "changed nested image")
        const changed = await f.load()
        assert.notEqual(page_hash(changed, changed.pages[0], "unchanged shared inputs", ""), before)
    } finally { f.close() }
})

test("HTML base URLs resolve locally and remote documents never trigger discovery requests", async () => {
    const f = fixture()
    try {
        f.put("content/articles/main.md", '[Local](local.html) [Remote](remote.html)')
        f.put("content/articles/local.html", '<base href="pictures/"><img src="photo.png">')
        f.put("content/articles/pictures/photo.png", "local photo")
        f.put("content/articles/remote.html", '<base href="https://remote.invalid/"><img src="not-a-local-file.png">')
        const model = await f.load()
        assert.deepEqual(model.diag.errors, []); assert.deepEqual(model.diag.warnings, [])
        assert(model.resources.has("/srv/pages/home/pictures/photo.png"))
    } finally { f.close() }
})

for (const reference of ["../../.env", "../private.md", "./.private/keys.txt", "../../%2e%2e/.env"]) test(`automatic discovery excludes private or escaping reference ${reference}`, async () => {
    const f = fixture()
    try {
        f.put(".env", "PRIVATE_SENTINEL=synthetic secret")
        f.put("content/articles/main.md", `[Private](${reference})`)
        f.put("content/private.md", "private declared source")
        f.put("content/secret.xml", '<project id="secret" name="Hidden" private="true"><window path="private.md" type="text/markdown"/></project>')
        const model = await f.load()
        assert(model.diag.errors.length > 0)
        assert(![...model.resources.values()].some(file => /(?:private\.md|\.env|keys\.txt)$/.test(file)))
    } finally { f.close() }
})

test("only executable resource attributes are inspected; Markdown source and HTML scripts stay inert", () => {
    const refs = document_references('<div data="not-a-resource"><script>fetch("private.txt")</script><style>a{background:url(picture.png)}</style><video poster="cover.png"></video></div>', ".html")
    assert.deepEqual(refs.references, ["picture.png", "cover.png"])
    assert.deepEqual(document_references('```md\n![not active](private.png)\n```\n\n![active][photo]\n\n[photo]: public.png', ".md").references, ["public.png"])
})

test("published aliases and API links do not become missing filesystem references", async () => {
    const f = fixture()
    try {
        f.put("content/articles/main.md", '[This source](/srv/pages/home/main.md) [API](/api/example/v1/data)')
        const model = await f.load()
        assert.deepEqual(model.diag.errors, []); assert.deepEqual(model.diag.warnings, [])
        assert.equal(model.resources.size, 1)
    } finally { f.close() }
})

test("transitive references cannot follow a directory junction outside content", async () => {
    const f = fixture()
    try {
        f.put("private/key.txt", "synthetic private value"); f.put("content/articles/main.md", '[Outside](linked/key.txt)')
        symlinkSync(join(f.root, "private"), join(f.root, "content/articles/linked"), "junction")
        const model = await f.load()
        assert(model.diag.errors.some(error => /private data/.test(error)))
        assert(![...model.resources.keys()].some(url => url.endsWith("key.txt")))
    } finally { rmSync(join(f.root, "content/articles/linked"), { force: true, recursive: true }); f.close() }
})

test("a confidential project's source cannot be republished through a public document", async () => {
    const f = fixture()
    try {
        f.put("content/articles/main.md", '[Private](../secret.md)')
        f.put("content/secret.md", "synthetic confidential source")
        f.put("content/secret.xml", '<project id="protected" name="Protected" date="2026" confidential><window path="secret.md" type="text/markdown"/></project>')
        const model = await f.load()
        assert(model.diag.errors.length > 0)
        assert(![...model.resources.values()].some(file => file.endsWith("secret.md")))
    } finally { f.close() }
})

test("inline Markdown discovers relative images while confidential inline documents remain unpublished", async () => {
    const f = fixture()
    try {
        f.put("content/pages.xml", '<page path="/" name="Home"><desk><window type="text/markdown" data="![Local](image.png)"/></desk></page><project id="protected" name="Private" date="2026" confidential><window type="text/markdown" data="![Private](secret.png)"/></project>')
        f.put("content/image.png", "public image"); f.put("content/secret.png", "private image")
        const model = await f.load()
        assert.deepEqual(model.diag.errors, []); assert(model.resources.has("/srv/pages/home/image.png"))
        assert(![...model.resources.values()].some(file => file.endsWith("secret.png")))
        const before = page_hash(model, model.pages[0], "shared", "")
        f.put("content/image.png", "changed inline dependency")
        const changed = await f.load()
        assert.notEqual(page_hash(changed, changed.pages[0], "shared", ""), before)
    } finally { f.close() }
})
