import { test } from "node:test"
import assert from "node:assert/strict"
import { roles, select_roles } from "../../../src/server/role.ts"
test("roles select configured defaults, expand services and name an exclusive holder before starting", () => {
    const nodes = [{ id: "home", roles: ["repo", "api"] }, { id: "pi", roles: ["people"] }]
    assert.deepEqual(select_roles(nodes, "home", []), ["repo", "api"])
    assert.deepEqual(select_roles([], "unlisted", []), roles.map(role => role.name))
    assert.deepEqual(select_roles([], "home", ["services"]), roles.map(role => role.name))
    assert.deepEqual(select_roles(nodes, "home", ["api", "api"]), ["api"])
    assert.throws(() => select_roles(nodes, "home", ["people"]), /Exclusive role people.*pi/)
    assert.throws(() => select_roles(nodes, "home", ["unknown"]), /Unknown node role/)
})
