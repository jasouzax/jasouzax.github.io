import { test } from "node:test"
import assert from "node:assert/strict"
import { plugin_converters } from "../../../desk/conversion/plugins.ts"
import { execute, route } from "../../../desk/conversion/graph.ts"
import { plugin_conversion_edges, plugin_conversion_fields, type plugin_info } from "../../../shared/content/plugin.ts"

test("declared converters form wildcard and multistage routes without loading code during discovery", async () => {
    let loaded = 0, wasm_loaded = 0
    const declarations: plugin_info[] = [
        { id: "decode", version: "1", from: "application/x-example", to: "text/plain", script: "/decode.js", script_sha256: "a".repeat(64) },
        { id: "json", version: "1", from: "text/*", to: "application/json", script: "/json.js", script_sha256: "b".repeat(64), options: '[{"key":"prefix","label":"Prefix","value":"example"}]' },
    ]
    const edges = plugin_converters(declarations, async url => {
        loaded++
        return { convert: async context => {
            await context.load_wasm()
            return new Blob([url === "/decode.js" ? await context.file.text() : JSON.stringify({ value: context.options.prefix + await context.file.text() })], { type: context.to })
        } }
    }, async () => { wasm_loaded++; return WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])) })
    assert.equal(loaded, 0)
    const path = route(edges, "application/x-example", "application/json")!
    assert.equal(path.length, 2); assert.equal(path[1].fields![0].key, "prefix")
    const output = await execute(path, new Blob(["data"], { type: "application/x-example" }), { prefix: "test:" }, new AbortController().signal)
    assert.equal(await output.text(), '{"value":"test:data"}'); assert.equal(loaded, 2); assert.equal(wasm_loaded, 2)
    assert.equal(route(edges, "application/x-example", "image/png"), null)
})

test("converter declarations reject incomplete edges, wildcard outputs and unsafe option schemas", () => {
    const base = { id: "sample", version: "1", from: "text/plain", to: "application/json", script: "/script.js" }
    assert.deepEqual(plugin_conversion_edges({ ...base, from: "text/*,text/plain" }), [{ from: "text/*", to: "application/json" }, { from: "text/plain", to: "application/json" }])
    for (const changed of [{ to: undefined }, { script: undefined }, { to: "image/*" }, { from: "not a mime" }, { flow: "compare" }]) assert.throws(() => plugin_conversion_edges({ ...base, ...changed }))
    for (const options of ['{}', '[{"key":"mime","label":"Bad","value":"x"}]', '[{"key":"a","label":"A","value":""},{"key":"a","label":"B","value":""}]', '[{"key":"size","label":"Size","value":"1","type":"number","min":"bad"}]']) assert.throws(() => plugin_conversion_fields({ ...base, options }))
})

test("aborted or invalid plugin outputs cannot reach subsequent conversion stages", async () => {
    const plugin = { id: "sample", version: "1", from: "text/plain", to: "application/json", script: "/script.js" }, signal = AbortSignal.abort()
    let loaded = false
    const edges = plugin_converters([plugin], async () => { loaded = true; return {} })
    await assert.rejects(execute(edges, new Blob(), {}, signal)); assert.equal(loaded, false)
    await assert.rejects(execute(edges, new Blob(), {}, new AbortController().signal), /does not export convert/)
    const invalid = plugin_converters([plugin], async () => ({ convert: async () => new Blob([], { type: "text/html" }) }))
    await assert.rejects(execute(invalid, new Blob(), {}, new AbortController().signal), /Expected application\/json/)
})
