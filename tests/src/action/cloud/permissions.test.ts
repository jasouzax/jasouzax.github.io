import { test } from "node:test"
import assert from "node:assert/strict"
import { permission_problems, write_permissions, type Token_Policy } from "../../../../src/action/cloud/permissions.ts"

const account = "a".repeat(32), zone = "b".repeat(32)
const groups = write_permissions.flatMap(permission => permission.alternatives[0].map(id => ({ id })))
const policy = (resources: Record<string, unknown>, effect = "allow"): Token_Policy => ({ resources, effect, permission_groups: groups })

test("write permissions are checked against account/zone scope and explicit denies override allows", () => {
    const all = policy({ [`com.cloudflare.api.account.${account}`]: "*" })
    assert.deepEqual(permission_problems([all], account, zone), [])
    assert.equal(permission_problems([policy({ "com.cloudflare.api.account.other": "*" })], account, zone).length, write_permissions.length)
    const dns = write_permissions.find(permission => permission.name === "DNS Write")!
    const denied = { ...policy({ [`com.cloudflare.api.account.zone.${zone}`]: "*" }, "deny"), permission_groups: dns.alternatives[0].map(id => ({ id })) }
    assert.deepEqual(permission_problems([all, denied], account, zone), ["missing DNS Write for the selected zone"])
    assert.deepEqual(permission_problems([all, { ...denied, resources: { "com.cloudflare.api.account.zone.other": "*" } }], account, zone), [])
})

test("zone-only grants cannot supply account writes and nested account zone resources are honored", () => {
    const zone_policy = policy({ [`com.cloudflare.api.account.${account}`]: { "com.cloudflare.api.account.zone.*": "*" } })
    const missing = permission_problems([zone_policy], account, zone)
    assert(missing.length > 0); assert(missing.every(problem => problem.endsWith("selected account")))
    assert(permission_problems(undefined, account, zone)[0].includes("API Tokens Read"))
    assert.equal(permission_problems([], account, zone).length, write_permissions.length)
})

test("separate Access apps/policies grants satisfy the combined resource without requiring obsolete groups", () => {
    const full = policy({ "com.cloudflare.api.account.*": "*" })
    full.permission_groups = full.permission_groups.filter(group => group.id !== "1e13c5124ca64b72b1969a67e8829049")
    full.permission_groups.push({ id: "ad7a6f88896d498f98eb30592abfbbf4" }, { id: "e9e3e5ccdebf43dbb1c9576fe74dfaab" })
    assert.deepEqual(permission_problems([full], account, zone), [])
    full.permission_groups.pop()
    assert(permission_problems([full], account, zone).some(problem => problem.includes("Access: Apps and Policies")))
})
