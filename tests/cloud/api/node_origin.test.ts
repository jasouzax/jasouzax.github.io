import { test } from "node:test"
import assert from "node:assert/strict"
import { node_origin } from "../../../cloud/api/node_origin.ts"
import { agent_url } from "../../../shared/protocol/nodes.ts"
import { sign_upgrade } from "../../../src/server/link/sign.ts"
import { verify_origin } from "../../../shared/sign.ts"

test("node administration selects only deployment-authored origins without fallback for unknown nodes", () => {
    const env = { PERSONAL_ORIGIN: "https://home-server.example.com", NODE_ORIGINS: JSON.stringify({ office: "https://office-server.example.com" }) }
    assert.equal(node_origin(env, "office"), "https://office-server.example.com")
    assert.equal(node_origin(env, "personal"), env.PERSONAL_ORIGIN)
    assert.equal(node_origin(env, "unknown"), undefined)
    assert.throws(() => node_origin(env, "../office"), /Invalid/)
    assert.throws(() => node_origin({ NODE_ORIGINS: '{"office":"http://169.254.169.254"}' }, "office"), /Invalid/)
})
test("the node identity and roles are covered by the upgrade signature", async () => {
    const url = agent_url("https://example.com", { JAZU_NODE_ID: "office", JAZU_NODE_ROLES: "api,browser" }), secret = "s".repeat(40)
    const headers = sign_upgrade(secret, url)
    assert.equal(await verify_origin(new Request(url, { headers }), secret, new Map()), true)
    const tampered = new URL(url); tampered.searchParams.set("roles", "people")
    assert.equal(await verify_origin(new Request(tampered, { headers }), secret, new Map()), false)
    assert.throws(() => agent_url("https://example.com", { JAZU_NODE_ID: "../bad" }), /Invalid/)
})
