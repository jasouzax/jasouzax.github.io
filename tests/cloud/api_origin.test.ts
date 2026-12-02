import { test } from "node:test"
import assert from "node:assert/strict"
import { api_cors, api_origins, api_preflight, api_redirect } from "../../cloud/gateway/origin.ts"
import { local_request } from "../../cloud/router/local.ts"
const env = { DOMAIN: "staging.example.com", API_ORIGIN: "https://api-staging.example.com" }
test("owner API responses use a distinct origin and credential-free website CORS", () => {
    const source = new Request("https://staging.example.com/api/sample/v1/events?x=1"), redirected = api_redirect(source, env)!
    assert.equal(redirected.status, 307); assert.equal(redirected.headers.get("location"), "https://api-staging.example.com/api/sample/v1/events?x=1")
    const request = new Request("https://api-staging.example.com/api/sample/v1/", { headers: { origin: "https://staging.example.com" } })
    assert.equal(api_redirect(request, env), null)
    const response = api_cors(request, Response.json({ data: true }), env)
    assert.equal(response.headers.get("access-control-allow-origin"), "https://staging.example.com")
    assert.equal(response.headers.get("access-control-allow-credentials"), null)
    assert.equal(api_preflight(new Request(request, { method: "OPTIONS", headers: { origin: "https://evil.example.com", "access-control-request-method": "POST" } }), env)?.status, 403)
    assert.equal(api_preflight(new Request(request, { method: "OPTIONS", headers: { origin: "https://staging.example.com", "access-control-request-method": "POST", "access-control-request-headers": "content-type,x-jazu-api-session" } }), env)?.status, 204)
    assert.throws(() => api_origins(request, { ...env, API_ORIGIN: "https://staging.example.com" }))
    assert.throws(() => api_origins(request, { ...env, API_ORIGIN: "https://evil.example.com/path" }))
})
test("local owner API isolation uses separate ports for each LAN host without requiring DNS", () => {
    const env = { DOMAIN: "localhost", LOCAL_HOSTS: '["localhost","192.168.1.10"]', LOCAL_SITE_PORT: "8443", LOCAL_API_PORT: "9443" }
    assert.deepEqual(api_origins(new Request("https://192.168.1.10:8443/api/example/v1/"), env), { site: "https://192.168.1.10:8443", api: "https://192.168.1.10:9443" })
    assert.throws(() => api_origins(new Request("https://localhost:8443/"), { ...env, LOCAL_API_PORT: "8443" }))
    const request = new Request("http://localhost:8443/", { headers: { "x-jazu-local-token": "trusted-proxy", "x-forwarded-proto": "https", "x-jazu-local-site-port": "8443", "x-jazu-local-api-port": "10443" } })
    assert.equal(api_origins(local_request(request, "wrong-token"), env).api, "http://localhost:9443")
    assert.equal(api_origins(local_request(request, "trusted-proxy"), env).api, "https://localhost:10443")
    const onion = `${"a".repeat(56)}.onion`
    assert.equal(api_origins(new Request(`http://${onion}:9443/`), { ...env, LOCAL_HOSTS: JSON.stringify([onion]) }).site, `http://${onion}`)
})
