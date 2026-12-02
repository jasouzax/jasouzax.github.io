import { test } from "node:test"
import assert from "node:assert/strict"
import { new_node_arguments, node_launch } from "../../../../src/action/node/request.ts"
import { parse_cli } from "../../../../src/cli/parse.ts"
import { process_graph } from "../../../../src/cli/schedule.ts"
test("new-node methods distinguish a local install from an optional private SSH target", () => {
    assert.deepEqual(new_node_arguments(["home"]), { id: "home", method: "script" })
    assert.deepEqual(new_node_arguments(["home", "exe"]), { id: "home", method: "exe" })
    assert.deepEqual(new_node_arguments(["home", "cont"]), { id: "home", method: "container" })
    assert.deepEqual(new_node_arguments(["home", "user:synthetic@host", "container"]), { id: "home", method: "container", connection: "user:synthetic@host" })
    for (const operands of [[], ["../home"], ["home", "script", "unused"], ["home", "user@host", "invalid"], ["home", ""], ["home", "user@host", ""]]) assert.throws(() => new_node_arguments(operands))
    assert.throws(() => process_graph(parse_cli(["node", "new", "home", "user@host", "invalid"])), /install method/)
})
test("worker payloads omit every SSH operand while the scoped environment retains the selected connection", () => {
    const first = "person:synthetic-secret@host", second = "other:another-secret@host2"
    const invocation = parse_cli(["-nn", "home", first, "script", "-nr", "-nn", "backup", second, "exe"]), graph = process_graph(invocation)
    const launch = node_launch(graph[0], invocation), text = JSON.stringify(launch.payload)
    assert.equal(launch.connection, first)
    assert(!text.includes(first)); assert(!text.includes(second)); assert(!text.includes("synthetic-secret")); assert(!text.includes("another-secret"))
    assert.deepEqual(launch.payload.node.request.operands, ["home", "script"])
    assert.equal(launch.payload.node.request.values.node_new_remote, "true")
    assert.equal(invocation.actions[0].operands[1], first, "The parent retains its in-memory original")
})
