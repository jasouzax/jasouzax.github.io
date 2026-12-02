/* Public node descriptors validate independently of credentials, runtime services and cloud availability. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { resolve_config } from "../../shared/config.ts"
import { node_origin, role_origin, role_nodes,node_listener_port } from "../../shared/nodes.ts"
import { roles } from "../../src/server/role.ts"
import { actions } from "../../src/cli/registry.ts"
import { headers_file } from "../../engine/routes/_headers.tsx"
import { agent_url, registration } from "../../shared/protocol/nodes.ts"

test("explicitly empty node roles stay empty in signed connection URLs", () => {
    assert.deepEqual(registration("personal", []), { id: "personal", roles: [] })
    const url = new URL(agent_url("https://example.com", { JAZU_NODE_ID: "personal", JAZU_NODE_ROLES: "" }))
    assert.equal(url.searchParams.get("roles"), "")
    assert.equal(registration("personal", [""]), null)
})

test("node lists retain role membership and per-node serve settings with deterministic origins", () => {
    const nodes = [{ id: "home", roles: ["repo", "pipeline"], serve: { port: 9000, static: true } }, { id: "pc", roles: ["api", "browser"] }, { id: "backup", roles: ["repo"] }]
    const config = resolve_config({ base_url: "https://example.com", servers: nodes })
    assert.deepEqual(config.servers, nodes)
    assert.deepEqual(role_nodes(config.servers, "repo").map(node => node.id), ["home", "backup"])
    assert.equal(node_origin(config.base_url, "home"), "https://home-server.example.com")
    assert.equal(role_origin(config, "repo"), "https://home-server.example.com")
    assert.equal(role_origin(config, "api"), "https://pc-server.example.com")
    assert.equal(role_origin(config, "people"), undefined)
    assert.deepEqual(config.serve, { host: "0.0.0.0", port: 8080, static: false })
})
test("node and serving validation reject ambiguous identities and unsafe settings without a legacy alias", () => {
    for (const servers of [{}, [{ id: "../home", roles: [] }], [{ id: "UPPER", roles: [] }], [{ id: "a".repeat(57), roles: [] }], [{ id: "home", roles: [] }, { id: "home", roles: [] }], [{ id: "home", roles: ["repo", "repo"] }], [{ id: "home", roles: "repo" }], [{ id: "home", roles: [], serve: { port: 65536 } }]]) assert.throws(() => resolve_config({ servers }))
    for (const serve of [{ port: -1 }, { port: 1.5 }, { static: "true" }, { host: "host/path" }, { onion: "short.onion" }, { cert: "" }]) assert.throws(() => resolve_config({ serve }))
    assert.throws(() => resolve_config({ personal_server: "https://legacy.example.com" }), /personal_server is retired/)
    assert.throws(() => resolve_config({ servers: [{ id: "home", roles: ["services"] }] }), /Unknown node role services on home/)
    assert.throws(() => resolve_config({ servers: [{ id: "home", roles: ["typo"] }] }), /Unknown node role typo on home/)
    assert.equal(resolve_config({ serve: { onion: `${"a".repeat(56)}.onion` } }).serve.onion, `${"a".repeat(56)}.onion`)
})
test("the command registry reads the node role table instead of declaring another role vocabulary", () => {
    const modifiers = actions.find(action => action.word === "node")!.modifiers
    for (const role of roles) assert(modifiers.some(modifier => modifier.word === role.name && modifier.letter === role.letter))
    assert.equal(roles.find(role => role.name === "people")!.kind, "exclusive")
    assert(roles.filter(role => role.name !== "people").every(role => role.kind === "overlay"))
})
test("configured onion addresses become clearnet discovery headers without accepting header injection", () => {
    const address = `${"a".repeat(56)}.onion`
    assert(headers_file([], [], "https://example.com", address).includes(`  Onion-Location: http://${address}/`))
    assert(!headers_file([]).includes("Onion-Location"))
    assert.throws(() => headers_file([], [], "", `${address}\nInjected: value`), /onion/)
})

test("deployment settings select separate script and container installs without SSH credentials", () => {
    const script = { method: "script", directory: "/srv/jazu/master", branch: "master", service: "jazu-node" }
    const container = { method: "container", directory: "/srv/jazu/staging", branch: "staging", container: "jazu-staging", ports: ["127.0.0.1:8789:8788"] }
    assert.equal(resolve_config({servers:[{id:"personal", roles:["repo"], deployment:script}, {id:"staging",roles:["api"],deployment:container}]}).servers.length, 2)
    for (const d of [{...script,directory:"/"}, {...script,directory:"/srv/../root"}, {...script,branch:"--upload-pack=x"}, {...script,service:"x;id"}, {...container,ports:["/var/run/docker.sock:/var/run/docker.sock"]}, {...container,ports:["99999:80"]}]) assert.throws(() => resolve_config({servers:[{id:"bad",roles:[],deployment:d}]}))
})
test("cloud node ports follow allocated native listeners and container loopback mappings",()=>{
    assert.equal(node_listener_port({id:"home",roles:["api"],deployment:{method:"exe",directory:"/opt/jazu/nodes/home/code",site_directory:"/opt/jazu/nodes/home/site",branch:"staging",service:"jazu-home",http_port:41000}}),41000)
    const node={id:"home",roles:["api"],deployment:{method:"container" as const,directory:"/opt/jazu/nodes/home/code",site_directory:"/opt/jazu/nodes/home/site",branch:"staging",container:"jazu-home",ports:["127.0.0.1:42000:8788"]}}
    assert.equal(node_listener_port(node),42000)
    assert.equal(node_listener_port({...node,deployment:{...node.deployment,site_directory:undefined,ports:["127.0.0.1:43000:8790"]}}),43000)
    assert.throws(()=>node_listener_port({...node,deployment:{...node.deployment,ports:[]}}),/no loopback listener mapping/)
})
