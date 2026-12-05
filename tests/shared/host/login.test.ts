import { test } from "node:test"
import assert from "node:assert/strict"
import { host_login_required, authenticated_host } from "../../../shared/host/login.ts"

test("startup lock requires both Electron and OS root", () => {
    for (const electron of [false, true]) for (const uid of [undefined, -1, 0, 1000]) {
        assert.equal(host_login_required(electron, uid), electron && uid === 0)
    }
})

test("native root authority fails closed and checks a fresh server session", async () => {
    for (const value of [{}, { host_login: true, user: null }, { user: { role: "owner" } }, { host_login: true, user: { role: "client" } }]) {
        assert.equal(await authenticated_host(async () => Response.json(value)), false)
    }
    assert.equal(await authenticated_host(async () => { throw new Error("Offline") }), false)
    assert.equal(await authenticated_host(async () => new Response("unavailable", { status: 503 })), false)
    let signed_in = true, calls = 0
    const fetch = async () => { calls++; return Response.json({ host_login: true, user: signed_in ? { role: "owner" } : null }) }
    assert.equal(await authenticated_host(fetch), true)
    signed_in = false
    assert.equal(await authenticated_host(fetch), false)
    assert.equal(calls, 2)
})
