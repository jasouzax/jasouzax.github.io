import { test } from "node:test"
import assert from "node:assert/strict"
import { host_authenticator, host_identity, verify_host_password } from "../../../../src/action/serve/identity.ts"

const identity = { subject: "host:1000", username: "test", email: "test@localhost", name: "Test" }
const login = (username = "test", password = "synthetic") => new Request("http://identity/verify", { method: "POST", body: JSON.stringify({ username, password }) })
test("host identity never verifies another account and bounds credentials", async () => {
    assert.equal(await verify_host_password(`${host_identity().username}-other`, "synthetic"), false)
    assert.equal(await verify_host_password(host_identity().username, ""), false)
    let calls = 0, time = 1000
    const verify = host_authenticator(identity, async () => { calls++; return false }, () => time)
    assert.equal((await verify(login("other"))).status, 401); assert.equal(calls, 0)
    for (let i = 0; i < 4; i++) assert.equal((await verify(login())).status, 401)
    assert.equal((await verify(login())).status, 429); assert.equal(calls, 4)
    time += 30001
    assert.equal((await verify(login())).status, 401)
})
test("host verifier serializes attempts, limits bodies and returns only public identity", async () => {
    let complete!: (value: boolean) => void
    const verify = host_authenticator(identity, () => new Promise(resolve => { complete = resolve }))
    const pending = verify(login())
    await new Promise(resolve => setImmediate(resolve))
    assert.equal((await verify(login())).status, 429)
    complete(true)
    assert.deepEqual(await (await pending).json(), { ...identity, remember: false })
    assert.equal((await verify(new Request("http://identity/verify", { method: "POST", body: "x".repeat(8193) }))).status, 413)
    assert.equal((await verify(new Request("http://identity/verify", { method: "POST", body: "null" }))).status, 400)
    assert.equal((await verify(new Request("http://identity/verify"))).status, 404)
})
