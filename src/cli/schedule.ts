/* Expand the invocation into a dependency DAG and run tasks/services with independent failure propagation. */
import { hostname } from "node:os"
import { action_def } from "./registry.ts"
import { Syntax_Error, type Action_Request, type Invocation } from "./parse.ts"
import { new_node_arguments } from "../action/node/request.ts"

export type Dependency = { id: number, when: "done" | "ready" }
export type Process_Node = { id: number, label: string, request: Action_Request, kind: "task" | "service", needs: Dependency[], target?: string, selected?: boolean, skip_make?: boolean }
export type Ready_Info = { url?: string, fingerprint?: string }
export type Running_Process = { ready: Promise<Ready_Info>, done: Promise<number>, stop: () => Promise<void>, detach?: () => void }
export type Process_State = "pending" | "running" | "ready" | "done" | "failed" | "cancelled"
export type Schedule_Result = { code: number, states: Map<number, Process_State> }
export type Launcher = (node: Process_Node, ready: Map<number, Ready_Info>) => Promise<Running_Process> | Running_Process
const management = ["new", "go", "disable", "update", "admin", "custom"]

export function process_graph(invocation: Invocation): Process_Node[] {
    const graph: Process_Node[] = []
    const last_node = new Map<string, Process_Node>()
    let selected: string | undefined, make: Process_Node | undefined
    const add = (request: Action_Request, label: string, kind = action_def(request.action).kind, target?: string): Process_Node => {
        const copies = graph.filter(node => node.label === label || node.label.startsWith(`${label}#`)).length
        if (copies) label = `${label}#${copies + 1}`
        const node: Process_Node = { id: graph.length + 1, request: structuredClone(request), label, kind, needs: [], ...(target ? { target } : {}) }
        if (target) {
            const prior = last_node.get(target)
            if (prior) node.needs.push({ id: prior.id, when: prior.kind === "task" ? "done" : "ready" })
            last_node.set(target, node)
        }
        graph.push(node); return node
    }
    for (const request of invocation.actions) {
        if (request.action === "make") {
            make ??= add({ ...request, modifiers: [], values: {} }, "make", "task")
            if (request.modifiers.includes("watch")) make.request.values.dev = "true"
            if (request.modifiers.includes("watch") && !graph.some(node => node.label === "watch")) {
                const watch = add(request, "watch", "service"); watch.skip_make = true; watch.needs.push({ id: make.id, when: "done" })
            }
            continue
        }
        if (request.action !== "node") { add(request, request.action); continue }
        const operation = request.modifiers.find(word => management.includes(word))
        if (operation === "new") try { new_node_arguments(request.operands) } catch (error) { throw new Syntax_Error((error as Error).message) }
        const first = graph.length
        if (operation === "new" || operation === "go" || operation === "update" && request.operands.length) {
            selected = request.operands[0]
            if (!/^[a-z0-9](?:[a-z0-9-]{0,54}[a-z0-9])?$/.test(selected)) throw new Syntax_Error("Node names must be lowercase DNS labels")
        }
        const target = selected ?? hostname().toLowerCase(), remote = selected !== undefined
        const roles = request.modifiers.filter(word => !management.includes(word))
        if (operation) add({ ...request, modifiers: [operation] }, `${target}:${operation}`, "task", target)
        if (roles.length) {
            if (operation === "disable") graph.at(-1)!.request.modifiers.push(...roles)
            else add({ ...request, modifiers: roles, operands: [] }, remote ? `${target}:${roles.join("+")}` : roles.join("+"), remote ? "task" : "service", target)
        } else if (!operation) add(request, remote ? `${target}:node` : "node", remote ? "task" : "service", target)
        for (const node of graph.slice(first)) node.selected = remote
    }
    for (const node of graph) {
        for (const name of action_def(node.request.action).needs) {
            for (const dependency of graph.filter(candidate => candidate.id !== node.id && candidate.request.action === name && candidate.label !== "watch")) {
                if (!node.needs.some(edge => edge.id === dependency.id)) node.needs.push({ id: dependency.id, when: dependency.kind === "task" ? "done" : "ready" })
            }
        }
    }
    return graph
}

export async function run_graph(graph: Process_Node[], launch: Launcher, options: { detach?: boolean, signal?: AbortSignal } = {}): Promise<Schedule_Result> {
    const states = new Map<number, Process_State>(graph.map(node => [node.id, "pending"])), ready = new Map<number, Ready_Info>(), handles = new Map<number, Running_Process>()
    const terminal = (state: Process_State) => ["done", "failed", "cancelled"].includes(state)
    const ids = new Set(graph.map(node => node.id))
    for (const node of graph) if (node.needs.some(edge => !ids.has(edge.id) || edge.id === node.id)) throw new Error("Invalid process dependency")
    const visiting = new Set<number>(), visited = new Set<number>()
    const visit = (node: Process_Node): void => { if (visiting.has(node.id)) throw new Error("Cyclic process dependencies"); if (visited.has(node.id)) return; visiting.add(node.id); for (const edge of node.needs) visit(graph.find(item => item.id === edge.id)!); visiting.delete(node.id); visited.add(node.id) }
    graph.forEach(visit)
    return new Promise(resolve => {
        let finished = false, aborted = false, pumping = false
        let failure_code: number | undefined
        const cancel = (id: number): void => {
            const state = states.get(id)!
            if (terminal(state)) return
            states.set(id, "cancelled")
            void handles.get(id)?.stop().catch(() => {})
            for (const child of graph.filter(node => node.needs.some(edge => edge.id === id))) cancel(child.id)
        }
        const settle = (): void => {
            if (finished) return
            const complete = [...states.values()].every(terminal)
            const detached = options.detach && [...states.values()].every(state => terminal(state) || state === "ready")
            if (!complete && !detached) return
            finished = true; options.signal?.removeEventListener("abort", abort)
            if (detached) for (const [id, handle] of handles) if (states.get(id) === "ready") handle.detach?.()
            resolve({ code: aborted ? 130 : [...states.values()].includes("failed") ? failure_code ?? 1 : 0, states })
        }
        const pump = (): void => {
            if (finished || pumping) return
            pumping = true
            for (const node of graph) {
                if (states.get(node.id) !== "pending") continue
                if (node.needs.some(edge => ["failed", "cancelled"].includes(states.get(edge.id)!))) { cancel(node.id); continue }
                if (!node.needs.every(edge => states.get(edge.id) === "done" || edge.when === "ready" && states.get(edge.id) === "ready")) continue
                states.set(node.id, "running")
                void Promise.resolve().then(() => launch(node, ready)).then(handle => {
                    handles.set(node.id, handle)
                    if (states.get(node.id) === "cancelled") { void handle.stop(); return }
                    void handle.ready.then(info => { if (states.get(node.id) === "running" && node.kind === "service") { ready.set(node.id, info); states.set(node.id, "ready"); pump() } }).catch(() => {})
                    void handle.done.then(code => {
                        if (states.get(node.id) === "cancelled") return
                        const succeeded = code === 0 && (node.kind === "task" || states.get(node.id) === "ready")
                        states.set(node.id, succeeded ? "done" : "failed")
                        if (!succeeded && code) failure_code ??= code
                        if (!succeeded) for (const child of graph.filter(item => item.needs.some(edge => edge.id === node.id))) cancel(child.id)
                        if (node.request.action === "gui" && !options.detach) for (const other of graph) cancel(other.id)
                        pump()
                    }).catch(() => { states.set(node.id, "failed"); for (const child of graph.filter(item => item.needs.some(edge => edge.id === node.id))) cancel(child.id); pump() })
                }).catch(() => { states.set(node.id, "failed"); pump() })
            }
            pumping = false; settle()
        }
        const abort = (): void => { aborted = true; for (const node of graph) cancel(node.id); settle() }
        options.signal?.addEventListener("abort", abort, { once: true })
        if (options.signal?.aborted) abort()
        else pump()
    })
}
