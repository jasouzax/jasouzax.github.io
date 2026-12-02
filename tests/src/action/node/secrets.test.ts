import { test } from "node:test"
import assert from "node:assert/strict"
import { parseEnv } from "node:util"
import { node_secrets } from "../../../../src/action/node/secrets.ts"
const fixture = { SERVER_AGENT_SECRET: "a".repeat(32), ORIGIN_HMAC_SECRET: "b".repeat(32), CLOUDFLARE_API_TOKEN:"synthetic-provider", CLOUDFLARE_ACCOUNT_ID:"synthetic-account", SERVER_SSH:"synthetic-private-connection", SERVER_SSH_OTHER:"synthetic-other-connection", GOOGLE_CLIENT_SECRET:"synthetic-google" }
test("node dotenv includes only declared role secrets and never another node's access", () => {
    const repo = parseEnv(node_secrets(["repo"], fixture)), pipeline = parseEnv(node_secrets(["pipeline"], fixture)), browser = parseEnv(node_secrets(["browser"],fixture))
    assert.deepEqual(Object.keys(repo).sort(),["ORIGIN_HMAC_SECRET","SERVER_AGENT_SECRET"])
    assert.equal(pipeline.CLOUDFLARE_API_TOKEN,fixture.CLOUDFLARE_API_TOKEN)
    assert.equal(browser.GOOGLE_CLIENT_SECRET,fixture.GOOGLE_CLIENT_SECRET); assert(!browser.CLOUDFLARE_API_TOKEN)
    for (const result of [repo,pipeline,browser]) assert(!Object.keys(result).some(name=>name.startsWith("SERVER_SSH")))
})
test("dotenv values preserve literal symbols and unsafe representations fail without echoing values", () => {
    const JAZU_ORIGIN = "https://synthetic.invalid/path#part"
    assert.equal(parseEnv(node_secrets([], {...fixture,JAZU_ORIGIN})).JAZU_ORIGIN,JAZU_ORIGIN)
    assert.throws(()=>node_secrets([], {...fixture,JAZU_ORIGIN:"synthetic'\"`"}), error=>error instanceof Error && error.message.includes("JAZU_ORIGIN") && !error.message.includes("synthetic"))
    assert.throws(()=>node_secrets([],{}),/SERVER_AGENT_SECRET/)
})
