/* Parse public installation intent independently of SSH and keep the connection operand out of worker IPC. */
import { validate_nodes } from "../../../shared/nodes.ts"
import type { Action_Request, Invocation } from "../../cli/parse.ts"
import type { Process_Node } from "../../cli/schedule.ts"
export type Node_Method = "exe" | "script" | "container"
export type New_Node_Arguments = { id: string, method: Node_Method, connection?: string }
const methods = ["exe", "script", "container"]
const method_name = (value: string): string | undefined => methods.find(method => method.startsWith(value) && value.length > 0)
export function new_node_arguments(operands: string[]): New_Node_Arguments {
    if (operands.length < 1 || operands.length > 3) throw new Error("node new requires a name, optional SSH target and optional install method")
    const id = operands[0]; validate_nodes([{ id, roles: [] }])
    if (operands.slice(1).some(value => !value)) throw new Error("The SSH target or install method cannot be empty")
    let connection: string | undefined, method = "script"
    const local_method = operands[1] ? method_name(operands[1]) : undefined
    if (local_method) {
        if (operands[2]) throw new Error("The install method follows the optional SSH target")
        method = local_method
    } else { connection = operands[1]; method = operands[2] ? method_name(operands[2]) ?? "" : method }
    if (!methods.includes(method)) throw new Error("Choose the exe, script or container install method")
    return { id, method: method as Node_Method, ...(connection ? { connection } : {}) }
}
export function public_node_request(request: Action_Request): Action_Request {
    if (request.action !== "node" || !request.modifiers.includes("new")) return structuredClone(request)
    const { id, method, connection } = new_node_arguments(request.operands)
    return { ...structuredClone(request), operands: [id, method], values: { ...request.values, node_new_method: method, node_new_remote: connection ? "true" : request.values.node_new_remote ?? "false" } }
}
export function node_launch(node: Process_Node, invocation: Invocation): { payload: { node: Process_Node, invocation: Invocation }, connection?: string } {
    const connection = node.request.action === "node" && node.request.modifiers.includes("new") ? new_node_arguments(node.request.operands).connection : undefined
    return { payload: { node: { ...structuredClone(node), request: public_node_request(node.request) }, invocation: { ...structuredClone(invocation), env: {}, actions: invocation.actions.map(public_node_request) } }, ...(connection ? { connection } : {}) }
}
