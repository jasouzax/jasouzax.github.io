import { test } from "node:test"
import assert from "node:assert/strict"
import { node_lifetime } from "../../../../src/action/node/lifetime.ts"

test("shutdown is retained during startup and both signal subscriptions are released", async () => {
    const before = [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")]
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
        const lifetime = node_lifetime()
        try {
            assert.equal(lifetime.stopping, false)
            process.emit(signal)
            assert.equal(lifetime.stopping, true)
            await lifetime.stopped
        } finally { lifetime.close() }
        assert.deepEqual([process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")], before)
    }
})

test("closing an unstarted lifetime leaves no handlers behind", () => {
    const before = [process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")]
    const lifetime = node_lifetime()
    lifetime.close(); lifetime.close()
    assert.deepEqual([process.listenerCount("SIGINT"), process.listenerCount("SIGTERM")], before)
    assert.equal(lifetime.stopping, false)
})
