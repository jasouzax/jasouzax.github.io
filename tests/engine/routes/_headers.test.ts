import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { headers_file } from "../../../engine/routes/_headers.tsx"

const hash = (value: string) => createHash("sha256").update(value).digest("base64")
test("generated policy blocks event handlers, plugin documents, external base URLs and external form submissions", () => {
    const headers = headers_file([hash("boot()")], [hash("body{display:flex}")])
    for (const directive of ["base-uri 'self'", "object-src 'none'", "form-action 'self'", "script-src-attr 'none'", "frame-ancestors 'none'"]) assert(headers.includes(directive))
    const scripts = headers.match(/script-src ([^;]+)/)![1]
    assert(scripts.includes(`'sha256-${hash("boot()")}'`))
    assert(!scripts.includes("'unsafe-inline'"))
})

test("untrusted digest strings cannot inject CSP directives or response headers", () => {
    for (const value of ["", "' 'unsafe-inline", "abc; script-src *", "x\n  X-Injected: yes", "a".repeat(44), "a".repeat(42) + "=="]) {
        assert.throws(() => headers_file([value]), /SHA-256/)
        assert.throws(() => headers_file([], [value]), /SHA-256/)
    }
})
