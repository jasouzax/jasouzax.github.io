/** Desk map controller: active-menu selection, resource graph, accessible navigation and pan/zoom.
 * Authored fallback stays in its menu. Runtime graph DOM is rebuilt only when the graph changes.
 * Each desk owns its observers/listeners; dispose releases them before SPA navigation.
 */
import { state, label_of } from "../index.ts"
import { kernel } from "../kernel/process.ts"
import { flow_kind_of } from "../plugin/flow.ts"
import { type Map_Graph } from "./map/model.ts"
import { map_workspace } from "./map/workspace.ts"

type Map_Source = () => Map_Graph
const sources = new Set<Map_Source>()
let current: { mode: (on: boolean) => void, refresh: () => void } | null = null

export function register_map_resources(source: Map_Source, signal?: AbortSignal): () => void {
    if (signal?.aborted) return () => {}
    sources.add(source)
    current?.refresh()
    const dispose = () => { sources.delete(source); signal?.removeEventListener("abort", dispose); current?.refresh() }
    signal?.addEventListener("abort", dispose, { once: true })
    return dispose
}

export function show_windows(): void {
    if (state.desk?.dataset.displayMode === "map") current?.mode(false)
}

function numeric(value: string | undefined): number | undefined {
    return value?.trim() && Number.isFinite(Number(value)) ? Number(value) : undefined
}

function manual_graph(map: HTMLElement): Map_Graph {
    const graph: Map_Graph = {
        nodes: [...map.querySelectorAll<HTMLElement>("[data-map-node]")].map(node => ({
            id: node.dataset.mapNode!, name: (node.querySelector(":scope > .desk_map_label > .desk_map_name") ?? node.querySelector(":scope > .desk_map_label"))?.textContent?.trim() ?? node.dataset.mapNode!,
            info: node.querySelector(":scope > p")?.textContent ?? "", link: node.querySelector(":scope > .desk_map_label a")?.getAttribute("href") ?? undefined,
            icon: node.querySelector(":scope > .desk_map_label > .desk_map_icon")?.getAttribute("src") ?? node.querySelector(":scope > .desk_map_label > .desk_map_icon")?.textContent ?? undefined,
            parent: node.dataset.mapParent, x: numeric(node.dataset.mapX), y: numeric(node.dataset.mapY),
        })),
        edges: [...map.querySelectorAll<HTMLElement>("[data-map-from]")].map(edge => ({ from: edge.dataset.mapFrom!, to: edge.dataset.mapTo!, text: edge.dataset.mapText })),
    }
    for (const node of graph.nodes) if (node.parent && !graph.edges.some(edge => edge.from === node.parent && edge.to === node.id)) graph.edges.push({ from: node.parent, to: node.id })
    return graph
}

function auto_graph(page: HTMLElement, windows = page.dataset.path === "desk:windows"): Map_Graph {
    const graph: Map_Graph = { nodes: [], edges: [] }
    const entries = windows ? [] : [...page.querySelectorAll<HTMLElement>(".desk_side_item")]
    const entry_id = (entry: HTMLElement) => `entry:${entry.dataset.path ?? entry.dataset.computeId ?? entry.dataset.routerId ?? entry.dataset.entryId ?? entries.indexOf(entry)}`
    for (const entry of entries) {
        const head = entry.querySelector(":scope > details > summary, :scope > summary") ?? entry.querySelector(".desk_side_item_head")
        const link = head?.querySelector<HTMLAnchorElement>("a")
        const parent = entry.parentElement?.closest<HTMLElement>(".desk_side_item")
        const id = entry_id(entry)
        const parent_id = parent ? entry_id(parent) : undefined
        const mark = head?.querySelector(".desk_side_item_icon"), description = entry.querySelector(":scope > details > .desk_side_item_info, :scope > details > .desk_side_item_body > .desk_side_item_info")?.textContent || (entry.dataset.kind === "post" ? entry.querySelector(":scope > details > .desk_side_item_body")?.textContent?.trim().slice(0, 2000) : undefined)
        graph.nodes.push({ id, name: head?.querySelector(".desk_side_item_name")?.textContent?.trim() || link?.textContent || id, info: description || undefined, icon: mark instanceof HTMLImageElement ? mark.getAttribute("src") || undefined : mark?.textContent || undefined, link: link?.getAttribute("href") ?? (entry.dataset.path ? (/^[a-z][a-z0-9+.-]*:/i.test(entry.dataset.path) ? entry.dataset.path : `file://${entry.dataset.path}`) : undefined), parent: parent_id, kind: entry.dataset.routerId ? "router" : entry.dataset.computeId ? (entry.querySelector(":scope > details > .desk_side_item_body .desk_mount_home") ? "filesystem" : "computer") : undefined })
        if (parent_id) graph.edges.push({ from: parent_id, to: id })
    }
    if (!windows) { graph.nodes = [...new Map(graph.nodes.map(node => [node.id, node])).values()]; return graph }
    for (const item of state.windows) {
        const id = `window:${item.id}`
        graph.nodes.push({ id, name: label_of(item), info: item.path || item.mime, link: id, icon: item.icon, active: item === state.focused, hidden: item.minimized || item.hidden, parent: item.parent ? `window:${item.parent.id}` : undefined })
        if (item.parent) {
            const flow = flow_kind_of(item)
            graph.edges.push({ from: `window:${item.parent.id}`, to: id, text: flow || "clone" })
        }
        if (item.pid !== null) graph.edges.push({ from: `pid:${item.pid}`, to: id })
    }
    for (const proc of kernel.table.values()) {
        if (!proc.running && !state.windows.some(item => item.pid === proc.pid)) continue
        graph.nodes.push({ id: `pid:${proc.pid}`, name: proc.argv.join(" ") || `pid:${proc.pid}`, info: `pid:${proc.pid}`, link: `pid:${proc.pid}`, hidden: !state.windows.some(item => item.pid === proc.pid), parent: proc.ppid ? `pid:${proc.ppid}` : undefined })
        if (proc.ppid) graph.edges.push({ from: `pid:${proc.ppid}`, to: `pid:${proc.pid}` })
    }
    for (const source of sources) {
        try {
            const contributed = source()
            graph.nodes.push(...contributed.nodes.filter(node => typeof node.id === "string" && typeof node.name === "string"))
            graph.edges.push(...contributed.edges.filter(edge => typeof edge.from === "string" && typeof edge.to === "string"))
        } catch (error) { console.warn("Map resource provider failed", error) }
    }
    graph.nodes = [...new Map(graph.nodes.map(node => [node.id, node])).values()]
    return graph
}

export function init_map(desk: HTMLElement): () => void {
    const controller = map_workspace(desk, { graph: (map, page) => map.hasAttribute("data-map-auto") ? auto_graph(page, map.dataset.mapKind === "windows" || page.dataset.path === "desk:windows") : manual_graph(map) })
    current = controller
    return () => { controller.dispose(); if (current === controller) current = null }
}
