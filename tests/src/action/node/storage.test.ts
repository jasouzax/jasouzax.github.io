import { test } from "node:test"
import assert from "node:assert/strict"
import { container_build_mib } from "../../../../src/action/node/storage.ts"

test("container storage budgets cover unpacked snapshots and retain conservative unknown-image floors", () => {
    assert.equal(container_build_mib(), 8192)
    for (const size of [0, -1, NaN, Infinity]) assert.equal(container_build_mib(size), 4096)
    assert.equal(container_build_mib(3 * 1024 ** 3), 4096)
    assert.equal(container_build_mib(5 * 1024 ** 3), 6144)
    assert(container_build_mib(3_800_000_000) * 1048576 > 3_800_000_000 + 1024 ** 3)
})
