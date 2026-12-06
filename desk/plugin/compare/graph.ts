/** Find the least conversion work that makes both resources fit a declared comparator. */
import { case_flow, select_flow_case, type plugin_case, type plugin_target } from "../../../shared/content/plugin.ts"
import { normalize_mime, route, type Converter } from "../../conversion/graph.ts"
export type Comparison_Route = { entry: plugin_case, left: Converter[], right: Converter[], left_mime: string, right_mime: string }
export function comparison_route(cases: plugin_case[], left: plugin_target, right: plugin_target, left_edges: readonly Converter[], right_edges: readonly Converter[], supported: (entry: plugin_case) => boolean): Comparison_Route | null {
    const reachable = (mime: string, edges: readonly Converter[]) => [...new Set([normalize_mime(mime), ...edges.map(edge => edge.to)])].flatMap(target => {
        const path = normalize_mime(mime) === target ? [] : route(edges, mime, target)
        return path ? [{ mime: target, path }] : []
    })
    let best: Comparison_Route | null = null, cost = Infinity
    const a_paths = reachable(left.mime, left_edges), b_paths = reachable(right.mime, right_edges)
    for (const a of a_paths) {
        for (const b of b_paths) {
            if (a.path.length + b.path.length > cost) continue
            const entry = select_flow_case(cases, "compare", { ...left, mime: a.mime }, { ...right, mime: b.mime })
            if (!entry || case_flow(entry) !== "compare" || !supported(entry)) continue
            if (best && a.path.length + b.path.length === cost && cases.indexOf(entry) >= cases.indexOf(best.entry)) continue
            best = { entry, left: a.path, right: b.path, left_mime: a.mime, right_mime: b.mime }; cost = a.path.length + b.path.length
        }
    }
    return best
}
