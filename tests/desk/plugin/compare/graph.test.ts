import { test } from "node:test"
import assert from "node:assert/strict"
import { comparison_route } from "../../../../desk/plugin/compare/graph.ts"
import type { Converter } from "../../../../desk/conversion/graph.ts"
import type { plugin_case } from "../../../../shared/content/plugin.ts"
const target = (mime: string) => ({ mime, path: "file:///tmp/source", mode: "view", file: new Blob() })
const edge = (from: string, to: string): Converter => ({ id: `${from}:${to}`, from, to, extension: "bin", run: async () => new Blob([], { type: to }) })

test("comparison search converts either side and prefers the least total work", () => {
    const entry: plugin_case = { file: "true", mime: "text/plain", child_file: "true", child_mime: "text/plain", script: "/compare.js" }
    const plan = comparison_route([entry], target("application/x-a"), target("application/x-b"), [edge("application/x-a", "text/plain")], [edge("application/x-b", "application/json"), edge("application/json", "text/plain"), edge("application/x-b", "text/plain")], () => true)!
    assert.equal(plan.entry, entry); assert.equal(plan.left.length, 1); assert.equal(plan.right.length, 1)
    assert.equal(plan.left_mime, "text/plain"); assert.equal(plan.right_mime, "text/plain")
    const direct = comparison_route([entry], target("text/plain"), target("text/plain"), [edge("text/plain", "text/plain")], [], () => true)!
    assert.equal(direct.left.length + direct.right.length, 0)
})

test("comparison search respects file, URL and mode rules and rejects absent implementations", () => {
    const entry: plugin_case = { file: "true", view: "true", mime: "text/*", url: "file:///allowed/*", child_file: "true", child_view: "true", child_mime: "text/*", script: "/compare.js" }
    assert.equal(comparison_route([entry], target("text/plain"), target("text/plain"), [], [], () => true), null)
    const left = { ...target("text/plain"), path: "file:///allowed/file" }
    assert(comparison_route([entry], left, target("text/plain"), [], [], () => true))
    assert.equal(comparison_route([entry], left, { ...target("text/plain"), mode: "edit" }, [], [], () => true), null)
    assert.equal(comparison_route([entry], left, target("text/plain"), [], [], () => false), null)
    assert.equal(comparison_route([entry], { ...left, file: null }, target("text/plain"), [], [], () => true), null)
})
