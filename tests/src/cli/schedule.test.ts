/* Dependency behavior is driven by readiness/completion events, with no live cloud or GUI side effects. */
import { test } from "node:test"
import assert from "node:assert/strict"
import { parse_cli } from "../../../src/cli/parse.ts"
import { process_graph, run_graph, type Process_Node, type Ready_Info } from "../../../src/cli/schedule.ts"

function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done }); return { promise, resolve } }
const flush = () => new Promise<void>(resolve => setImmediate(resolve))

test("the scheduler preserves a service supervisor's restart exit status", async () => {
    const graph = process_graph(parse_cli(["version"]))
    const result = await run_graph(graph, () => ({ ready: Promise.resolve({}), done: Promise.resolve(75), stop: async () => {} }))
    assert.equal(result.code, 75)
})
function harness() {
    const started: string[] = [], stopped: string[] = [], detached: string[] = []
    const controls = new Map<string, { ready: ReturnType<typeof deferred<Ready_Info>>, done: ReturnType<typeof deferred<number>> }>()
    const launch = (node: Process_Node) => {
        started.push(node.label)
        const ready = deferred<Ready_Info>(), done = deferred<number>(); controls.set(node.label, { ready, done })
        return { ready: ready.promise, done: done.promise, async stop() { stopped.push(node.label); done.resolve(0) }, detach() { detached.push(node.label) } }
    }
    return { started, stopped, detached, controls, launch }
}
test("make and cloud start together; services and GUI start only after their readiness dependencies", async () => {
    const graph = process_graph(parse_cli(["-mw", "-s", ":8080", "-c", "-nra", "-g"])), h = harness()
    const result = run_graph(graph, h.launch)
    await flush(); assert.deepEqual(h.started, ["make", "cloud"])
    h.controls.get("make")!.done.resolve(0); h.controls.get("cloud")!.done.resolve(0)
    await flush(); assert(h.started.includes("watch") && h.started.includes("serve") && h.started.includes("repo+api")); assert(!h.started.includes("gui"))
    h.controls.get("repo+api")!.ready.resolve({}); await flush(); assert(!h.started.includes("gui"))
    h.controls.get("serve")!.ready.resolve({ url: "http://127.0.0.1:8080" }); await flush(); assert(h.started.includes("gui"))
    h.controls.get("gui")!.ready.resolve({}); await flush(); h.controls.get("gui")!.done.resolve(0)
    const ended = await result
    assert.equal(ended.code, 0); assert.deepEqual(new Set(h.stopped), new Set(["watch", "serve", "repo+api"]))
})
test("a failed task cancels its dependents and independent work still completes", async () => {
    const graph = process_graph(parse_cli(["-t", "-m", "-c"])), h = harness(), result = run_graph(graph, h.launch)
    await flush(); assert.deepEqual(h.started, ["test", "cloud"])
    h.controls.get("test")!.done.resolve(1); await flush(); assert(!h.started.includes("make"))
    h.controls.get("cloud")!.done.resolve(0)
    const ended = await result
    assert.equal(ended.code, 1); assert.equal(ended.states.get(graph.find(node => node.label === "make")!.id), "cancelled")
})
test("different selected nodes run in parallel and changes on each selected node remain serial", async () => {
    const graph = process_graph(parse_cli(["-ng", "home", "-nr", "-ng", "pc", "-nr"])), h = harness(), result = run_graph(graph, h.launch)
    await flush(); assert.deepEqual(h.started, ["home:go", "pc:go"])
    h.controls.get("home:go")!.done.resolve(0); await flush(); assert(h.started.includes("home:repo")); assert(!h.started.includes("pc:repo"))
    h.controls.get("pc:go")!.done.resolve(0); h.controls.get("home:repo")!.done.resolve(0); await flush(); h.controls.get("pc:repo")!.done.resolve(0)
    assert.equal((await result).code, 0)
})
test("abort stops services, detach releases ready services, and early service exit fails closed", async () => {
    const graph = process_graph(parse_cli(["-ss", ":0"])), h = harness(), controller = new AbortController()
    const result = run_graph(graph, h.launch, { signal: controller.signal }); await flush(); controller.abort()
    assert.equal((await result).code, 130); assert.deepEqual(h.stopped, ["serve"])
    const d = harness(), detached = run_graph(graph, d.launch, { detach: true }); await flush(); d.controls.get("serve")!.ready.resolve({}); assert.equal((await detached).code, 0); assert.deepEqual(d.detached, ["serve"])
    const e = harness(), early = run_graph(graph, e.launch); await flush(); e.controls.get("serve")!.done.resolve(0); assert.equal((await early).code, 1)
})
test("soft dependencies do not invent actions and cyclic plans cannot hang", async () => {
    const graph = process_graph(parse_cli(["-nra"])); assert(!graph.some(node => node.request.action === "cloud")); assert.equal(graph[0].needs.length, 0)
    const node: Process_Node = { id: 1, request: parse_cli(["version"]).actions[0], label: "version", kind: "task", needs: [{ id: 1, when: "done" }] }
    await assert.rejects(run_graph([node], harness().launch), /Invalid process dependency/)
})

 test("named updates work in word and flag forms and wait for selection", () => {
    for (const args of [["node", "update", "personal"], ["node", "go", "personal", "update"], ["-ng", "personal", "-nu"]]) {
        const graph = process_graph(parse_cli(args)), update = graph.at(-1)!
        assert.equal(update.target, "personal"); assert.equal(update.selected, true); assert.equal(update.kind, "task"); assert.deepEqual(update.request.modifiers, ["update"])
        if (graph.length > 1) assert.deepEqual(update.needs, [{id: graph[0].id, when: "done"}])
    }
    assert.equal(process_graph(parse_cli(["node", "update"]))[0].selected, false)
})
