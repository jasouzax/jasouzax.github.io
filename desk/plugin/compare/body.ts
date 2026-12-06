/** Comparisons own temporary projections; source documents and their drafts stay independent. */
import type { plugin_context } from "../loader.ts"
import type { Comparison_Route } from "./graph.ts"
import { latest_bytes, subscribe_edits } from "../flow.ts"
import { execute } from "../../conversion/graph.ts"
export type Comparison_Context = plugin_context & { left: Blob, right: Blob, left_mime: string, right_mime: string }
export function comparison_body(context: plugin_context, plan: Comparison_Route, compare: (context: Comparison_Context) => Promise<HTMLElement>): HTMLElement {
    const box = document.createElement("div"), status = document.createElement("p"), output = document.createElement("div")
    box.className = "desk_preview desk_comparison"; status.setAttribute("role", "status"); box.append(status, output)
    let active: AbortController | undefined, revision = 0
    const run = () => {
        active?.abort(); active = new AbortController()
        const signal = AbortSignal.any([context.signal, active.signal]), ticket = ++revision
        const parent = context.item.parent!, item = context.item
        if (!parent.file || !item.file || signal.aborted) return
        const file = (item: typeof parent): Blob => {
            const bytes = latest_bytes(item)
            return new Blob(bytes ? [new Uint8Array(bytes)] : [item.file!], { type: item.mime })
        }
        status.hidden = false; status.textContent = context.host.text("comparison_loading"); box.dataset.comparison = "loading"
        void Promise.all([execute(plan.left, file(parent), item.conversion ?? {}, signal), execute(plan.right, file(item), item.conversion ?? {}, signal)])
            .then(async ([left, right]) => {
                signal.throwIfAborted()
                return compare({ ...context, signal, left, right, left_mime: plan.left_mime, right_mime: plan.right_mime })
            }).then(node => {
                if (signal.aborted || ticket !== revision) return
                if (!(node instanceof HTMLElement)) throw new Error("Comparator did not return an HTMLElement")
                output.replaceChildren(node); status.hidden = true; box.dataset.comparison = "ready"
            }).catch(error => {
                if (signal.aborted || ticket !== revision) return
                output.replaceChildren(); status.textContent = `${context.host.text("comparison_failed")} ${String(error)}`; box.dataset.comparison = "failed"
            })
    }
    const off = [subscribe_edits(context.item.parent!, run), subscribe_edits(context.item, run)]
    context.signal.addEventListener("abort", () => { revision++; active?.abort(); off.forEach(unsubscribe => unsubscribe()) }, { once: true })
    run()
    return box
}
