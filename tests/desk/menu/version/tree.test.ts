import { test } from "node:test"
import assert from "node:assert/strict"
import { repository_tree } from "../../../../shared/repo/tree.ts"

test("repository trees accept inert unusual names but reject traversal, duplicates and false kinds", () => {
    const entry = { name: "read\tme.txt", mode: "100644", kind: "blob", hash: "a".repeat(40) }
    assert.deepEqual(repository_tree({ entries: [entry] }), [entry])
    for (const name of ["", ".", "..", "../secret", "a/b", "a\\b", "a\0b"]) assert.throws(() => repository_tree({ entries: [{ ...entry, name }] }))
    assert.throws(() => repository_tree({ entries: [entry, entry] }))
    assert.throws(() => repository_tree({ entries: [{ ...entry, kind: "tree" }] }))
    assert.throws(() => repository_tree({ entries: [{ ...entry, hash: "HEAD" }] }))
    assert.throws(() => repository_tree({ entries: Array(10001).fill(entry) }))
})
