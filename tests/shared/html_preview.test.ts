import { test } from "node:test"
import assert from "node:assert/strict"
import { DOMParser } from "linkedom"
import { html_preview } from "../../shared/html_preview.ts"

test("HTML previews use the document's public directory and honor an authored relative base", () => {
    const parse = new DOMParser() as unknown as globalThis.DOMParser
    for (const [source, expected] of [
        ['<html><head></head><body><img src="figure.png"></body></html>', "https://example.com/srv/blogs/post/article.html"],
        ['<html><head><base href="images/"></head><body><img src="figure.png"></body></html>', "https://example.com/srv/blogs/post/images/"],
    ]) {
        const result = html_preview(source, "file:///srv/blogs/post/article.html", "https://example.com", parse)
        const document = parse.parseFromString(result, "text/html")
        assert.equal(document.querySelector("base")!.getAttribute("href"), expected)
        assert.equal(document.querySelectorAll("base").length, 1)
        assert.equal(document.querySelector("img")!.getAttribute("src"), "figure.png")
    }
    const local = '<img src="private.png">'
    assert.equal(html_preview(local, "/home/user/private.html", "https://example.com"), local)
})
