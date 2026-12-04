/** Menu-specific map workspace. World coordinates and persisted documents never depend on viewport size. */
import { state, text, arrange, focus_window, new_window } from "../../index.ts"
import { open_source } from "../../window/index.ts"
import { filesystem_initialized } from "../../fs/opfs.ts"
import { account_identity } from "../../fs/account.ts"
import { subscribe_processes } from "../../kernel/process.ts"
import { map_image_icon } from "../../../shared/content/tags/map.ts"
import { place_nodes, zoom_at, type Map_Graph, type Map_Node } from "./model.ts"
import { cell, snap, connector, path_data, move_segment, type Point } from "./geometry.ts"
import { empty_document, type Map_Document, type Decoration } from "./document.ts"
import { map_storage, type Map_Storage } from "./storage.ts"
import { read_positions } from "./positions.ts"
import { directory_graph, preview_file } from "./directory.ts"
import { connect_flow, process_connections, disconnect_processes } from "./connections.ts"

const svg_ns = "http://www.w3.org/2000/svg"
function el<K extends keyof HTMLElementTagNameMap>(tag: K, name = "", value = ""): HTMLElementTagNameMap[K] { const node = document.createElement(tag); node.className = name; node.textContent = value; return node }
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string>): SVGElementTagNameMap[K] { const node = document.createElementNS(svg_ns, tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node }
const paths: Record<string, string> = { out: "M5 12h14", in: "M5 12h14M12 5v14", reset: "M3 10a9 9 0 1 1 2 8M3 3v7h7", text: "M4 5h16M12 5v15M8 20h8", rectangle: "M3 5h18v14H3z", image: "M3 3h18v18H3zM3 16l6-6 5 5 3-3 4 4M15 7h1", delete: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15", settings: "M4 5h16M4 12h16M4 19h16M8 2v6M16 9v6M9 16v6", resize: "M8 20l12-12M14 20l6-6" }
type Sized = Map_Node & { x: number, y: number, width: number, height: number }
type Hooks = { graph(map: HTMLElement, page: HTMLElement): Map_Graph }

export function map_workspace(desk: HTMLElement, hooks: Hooks): { dispose(): void, mode(on: boolean): void, refresh(): void } {
    const side = desk.querySelector<HTMLElement>(".desk_side")!, toggle = side?.querySelector<HTMLButtonElement>(".desk_side_mode")
    if (!side || !toggle) return { dispose() {}, mode() {}, refresh() {} }
    const abort = new AbortController(), signal = abort.signal
    const viewport = el("section", "desk_map_view"), surface = el("div", "desk_map_surface"), canvas = el("div", "desk_map_canvas"), grid = el("div", "desk_map_grid"), tools = el("div", "desk_map_tools"), crumbs = el("nav", "desk_map_breadcrumbs"), status = el("p", "desk_map_status")
    viewport.id = "desk_map_view"; viewport.hidden = true; viewport.setAttribute("aria-label", text("desk_map")); surface.tabIndex = 0; surface.setAttribute("aria-label", text("desk_map")); crumbs.setAttribute("aria-label", text("map_directory")); status.setAttribute("role", "status")
    surface.append(grid, canvas); viewport.append(surface, crumbs, tools, status); desk.append(viewport); toggle.setAttribute("aria-controls", viewport.id)
    let map: HTMLElement | null = null, page: HTMLElement | null = null, kind = "generic", readonly = false, loaded = false, serial = 0, graph_key = "", storage: Map_Storage | null = null, document_state = empty_document()
    let view = { x: 0, y: 0, scale: 1 }, file_path = "", desktop_scope = "", desktop_name = "", config = "", selected = "", suppress_click = false
    let files_graph: Map_Graph = { nodes: [], edges: [] }, nodes: Sized[] = [], current_graph: Map_Graph = { nodes: [], edges: [] }, directory_handle: import("../../fs/opfs.ts").dir_handle | undefined
    let saving: Promise<void> = Promise.resolve(), save_timer = 0, fit_pending = false
    const previews = new Map<string, string>(), pending_previews = new Set<string>()
    const decorative_controls: HTMLElement[] = []
    const report = (error: unknown) => { if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error) }
    function tool(action: string, label: string, run: () => void): HTMLButtonElement {
        const button = el("button", "desk_map_tool"); button.type = "button"; button.dataset.mapAction = action; button.title = button.ariaLabel = text(label)
        button.append(svg("svg", { viewBox: "0 0 24 24", width: "20", height: "20", "aria-hidden": "true" })); button.firstElementChild!.append(svg("path", { d: paths[action] || paths.settings, fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round" }))
        button.addEventListener("click", run, { signal }); tools.append(button); return button
    }
    const transform = () => {
        canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`
        grid.style.backgroundSize = `${cell * view.scale}px ${cell * view.scale}px`; grid.style.backgroundPosition = `${view.x}px ${view.y}px`
    }
    const zoom = (factor: number, x = surface.clientWidth / 2, y = surface.clientHeight / 2) => { view = zoom_at(view, factor, x, y); transform(); save_later() }
    function save_now(): void {
        clearTimeout(save_timer)
        if (!loaded || readonly || !storage) return
        document_state.view = { ...view }
        const target = storage, snapshot = structuredClone(document_state)
        saving = saving.catch(() => {}).then(() => target.write(snapshot)).catch(report)
    }
    function save_later(): void { clearTimeout(save_timer); save_timer = window.setTimeout(save_now, 180) }
    function fit_nodes(): void {
        if (!nodes.length) { view = { x: 0, y: 0, scale: 1 }; transform(); return }
        const left = Math.min(...nodes.map(node => node.x)), top = Math.min(...nodes.map(node => node.y)), right = Math.max(...nodes.map(node => node.x + node.width)), bottom = Math.max(...nodes.map(node => node.y + node.height))
        const scale = Math.max(.2, Math.min(1, (surface.clientWidth - 80) / Math.max(cell, right - left), (surface.clientHeight - 100) / Math.max(cell, bottom - top)))
        view = { x: 40 - left * scale, y: 40 - top * scale, scale }; transform()
    }
    function center(): void { if (["windows", "computes"].includes(kind)) fit_nodes(); else { view = { x: 0, y: 0, scale: 1 }; transform() }; save_later() }
    tool("out", "map_zoom_out", () => zoom(1 / 1.2)); tool("in", "map_zoom_in", () => zoom(1.2)); tool("reset", "map_reset", center)
    const center_point = () => ({ x: snap((surface.clientWidth / 2 - view.x) / view.scale), y: snap((surface.clientHeight / 2 - view.y) / view.scale) })
    function add_decoration(type: Decoration["kind"], image?: string): void {
        if (readonly || !loaded) return
        if (document_state.decorations.length >= 100) return report(new Error(text("map_decoration_limit")))
        const point = center_point(), decoration: Decoration = { id: crypto.randomUUID(), kind: type, ...point, width: type === "text" ? 160 : 240, height: type === "text" ? 80 : 160, text: type === "text" ? text("map_new_text") : "", color: "#56b7c7", ...(image ? { image } : {}) }
        document_state.decorations.push(decoration); selected = decoration.id; force(); save_now()
        if (type === "text") canvas.querySelector<HTMLTextAreaElement>(`[data-map-decoration="${decoration.id}"] textarea`)?.focus()
    }
    decorative_controls.push(tool("rectangle", "map_add_rectangle", () => add_decoration("rectangle")), tool("text", "map_add_text", () => add_decoration("text")))
    const image_input = el("input"); image_input.type = "file"; image_input.accept = "image/png,image/jpeg,image/webp,image/gif"; image_input.hidden = true; tools.append(image_input)
    decorative_controls.push(tool("image", "map_add_image", () => image_input.click()))
    image_input.addEventListener("change", () => { const file = image_input.files?.[0]; image_input.value = ""; if (!file) return; if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 5e6) return report(new Error(text("map_image_limit"))); const reader = new FileReader(); reader.onload = () => { if (!signal.aborted) add_decoration("image", String(reader.result)) }; reader.readAsDataURL(file) }, { signal })
    const color = el("input", "desk_map_color"); color.type = "color"; color.value = "#56b7c7"; color.ariaLabel = text("map_color"); tools.append(color); decorative_controls.push(color)
    color.addEventListener("input", () => { const item = document_state.decorations.find(item => item.id === selected); if (item) { item.color = color.value; force(); save_later() } }, { signal })
    decorative_controls.push(tool("delete", "map_delete_decoration", () => { document_state.decorations = document_state.decorations.filter(item => item.id !== selected); selected = ""; force(); save_now() }))
    const flow = el("select", "desk_map_flow"); flow.ariaLabel = text("map_flow_kind"); for (const name of ["clone", "convert", "compare"]) flow.append(new Option(text(`map_flow_${name}`), name)); tools.append(flow)
    function controls(): void { viewport.toggleAttribute("data-map-readonly", readonly); decorative_controls.forEach(control => { control.hidden = readonly || !["computes", "windows", "chats", "overview", "sessions", "generic"].includes(kind) }); flow.hidden = kind !== "windows" || readonly }

    function breadcrumbs(): void {
        crumbs.replaceChildren()
        const item = (name: string, run: () => void) => { const button = el("button", "", name); button.type = "button"; button.addEventListener("click", run, { signal }); crumbs.append(button) }
        if (kind === "files") {
            item("/", () => { void navigate("/") })
            let prefix = ""
            for (const name of file_path.split("/").filter(Boolean)) { prefix += "/" + name; const path = prefix; crumbs.append(el("span", "", "/")); item(name, () => { void navigate(path) }) }
        } else if (kind === "windows") { item(text("map_desktops"), () => { desktop_scope = ""; desktop_name = ""; void context() }); if (desktop_scope) { crumbs.append(el("span", "", "/")); item(desktop_name, () => {}) } }
        else crumbs.append(el("span", "", page?.dataset.menuName || text("desk_map")))
    }
    async function navigate(path: string): Promise<void> {
        save_now()
        const target = nodes.find(node => node.id === `file:${path}`)
        if (target && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
            const start = canvas.style.transform, scale = view.scale * 2, x = surface.clientWidth / 2 - (target.x + target.width / 2) * scale, y = surface.clientHeight / 2 - (target.y + target.height / 2) * scale
            await canvas.animate([{ transform: start, opacity: 1 }, { transform: `translate(${x}px,${y}px) scale(${scale})`, opacity: 0 }], { duration: 180, easing: "ease-in" }).finished.catch(() => {})
        }
        if (signal.aborted) return
        file_path = path; viewport.setAttribute("data-map-entering", ""); await context(); if (!signal.aborted) window.setTimeout(() => viewport.removeAttribute("data-map-entering"), 220)
    }
    async function context(): Promise<void> {
        const revision = ++serial
        readonly = !!map?.hasAttribute("data-map-readonly") || ["versions", "people"].includes(kind); controls()
        for (const url of previews.values()) URL.revokeObjectURL(url); previews.clear(); pending_previews.clear()
        loaded = false; storage = null; status.textContent = ""; document_state = empty_document(); view = { x: 0, y: 0, scale: 1 }; graph_key = ""; transform(); breadcrumbs()
        try {
            await filesystem_initialized(); if (revision !== serial || signal.aborted) return
            directory_handle = undefined
            if (kind === "files") { if (!file_path) file_path = account_identity().home; const result = await directory_graph(file_path); if (revision !== serial || signal.aborted) return; files_graph = result.graph; directory_handle = result.directory }
            const menu_index = [...side.querySelectorAll<HTMLElement>(":scope > .desk_side_page")].indexOf(page!), menu_key = page?.dataset.path || page?.dataset.menuName || String(menu_index)
            const key = `${location.pathname}:${menu_key}:${desk.dataset.compute || "vfs"}:${kind === "files" ? file_path : desktop_scope}`
            const target = await map_storage(key, directory_handle, map?.dataset.mapStorage)
            await saving
            const stored = ["versions", "people"].includes(kind) ? empty_document() : await target.read()
            if (!readonly && !account_identity().email && !Object.keys(stored.positions).length && kind !== "files") for (const [id, point] of Object.entries(read_positions(`jazu:map:${location.pathname}:${page?.dataset.path || menu_index}`))) stored.positions[id] = { x: snap(point.x), y: snap(point.y) }
            if (revision !== serial || signal.aborted) return
            if (target.readonly) { readonly = true; controls() }
            storage = target; document_state = stored; view = stored.view || view; fit_pending = !stored.view && ["windows", "computes"].includes(kind); loaded = true; transform(); breadcrumbs(); force()
        } catch (error) { if (revision === serial && !signal.aborted) { loaded = true; report(error); force() } }
    }
    function graph(): Map_Graph {
        if (kind === "files") return files_graph
        const result = hooks.graph(map!, page!)
        if (kind === "windows") {
            const desktops = result.nodes.filter(node => node.id.startsWith("desktop:")); desktops.forEach(node => { node.kind = "desktop" })
            const owned = new Set(result.edges.filter(edge => edge.from === (desktop_scope ? `desktop:${desktop_scope}` : edge.from.startsWith("desktop:") ? edge.from : "")).map(edge => edge.to))
            let changed = true
            while (changed) { changed = false; for (const node of result.nodes) if (node.parent && owned.has(node.parent) && !owned.has(node.id)) { owned.add(node.id); changed = true } }
            for (const edge of result.edges) if (edge.from.startsWith("pid:") && owned.has(edge.to)) owned.add(edge.from)
            result.nodes = result.nodes.filter(node => desktop_scope ? owned.has(node.id) : !owned.has(node.id))
            result.edges = result.edges.filter(edge => !edge.from.startsWith("desktop:")); result.edges.push(...process_connections())
        }
        if (["chats", "sessions"].includes(kind)) result.edges = []
        if (kind === "versions") result.edges = result.edges.map(edge => ({ ...edge, from: edge.to, to: edge.from }))
        if (kind === "overview") for (const key of Object.keys(document_state.routes)) if (key.startsWith("link:")) { const [from, to] = key.slice(5).split("\u2192"); if (result.nodes.some(node => node.id === from) && result.nodes.some(node => node.id === to)) result.edges.push({ from, to }) }
        return result
    }
    function force(): void { graph_key = ""; render() }
    function render(): void {
        if (!map || !page || viewport.hidden || !loaded) return
        const graph_value = graph(); current_graph = graph_value
        const key = JSON.stringify([graph_value, document_state.positions, document_state.routes, document_state.decorations, config, selected])
        if (key === graph_key) return
        graph_key = key
        const focused = (document.activeElement as HTMLElement)?.closest<HTMLElement>("[data-map-id]")?.dataset.mapId
        nodes = place_nodes(graph_value, map.dataset.mapLayout || (kind === "people" ? "tree" : "graph")).map(node => {
            const width = kind === "computes" ? cell * 4 : kind === "versions" ? cell * 6 : kind === "overview" || kind === "windows" && node.kind !== "desktop" ? cell * 5 : cell * 3
            const height = kind === "computes" || kind === "overview" ? cell * 3 : kind === "versions" || kind === "windows" && node.kind !== "desktop" || kind === "generic" && node.info ? cell * 2 : cell
            const at = document_state.positions[node.id]
            return Object.assign({ ...node, x: snap(node.x), y: snap(node.y), width, height }, at)
        })
        canvas.replaceChildren()
        for (const decoration of document_state.decorations) draw_decoration(decoration)
        draw_edges()
        for (const node of nodes) {
            const card = el("div", "desk_map_node"); card.tabIndex = 0; card.dataset.mapId = node.id; card.dataset.mapNodeKind = node.kind || "resource"; card.toggleAttribute("data-active", !!node.active); card.toggleAttribute("data-hidden-resource", !!node.hidden); card.toggleAttribute("data-map-compact", node.width <= cell)
            Object.assign(card.style, { left: `${node.x}px`, top: `${node.y}px`, width: `${node.width}px`, height: `${node.height}px` })
            card.style.setProperty("--map-port-y", `${snap(node.height / 2)}px`)
            const icon = el("span", "desk_map_icon"); icon.setAttribute("aria-hidden", "true"); icon.textContent = node.icon || state.data?.icons?.[node.kind === "folder" || node.kind === "desktop" ? "folder" : kind === "computes" ? "compute" : "file"] || ""
            if (node.icon && map_image_icon(node.icon)) { const image = el("img", "desk_map_icon"); image.src = node.icon; image.alt = ""; card.append(image) } else card.append(icon)
            const label = el(node.link ? "a" : "span", "desk_map_node_name", node.name); if (label instanceof HTMLAnchorElement) label.href = node.kind === "desktop" ? "#map-desktop" : safe_link(node.link!); label.title = node.name; card.append(label)
            if (node.info && !["files", "people", "chats", "sessions"].includes(kind)) card.append(el("p", "desk_map_node_info", node.info))
            if (kind === "files" && node.kind === "file") image_preview(card, node)
            if (kind === "computes") configure(card, node)
            if (!readonly && ["computes", "windows", "overview"].includes(kind) && node.kind !== "desktop") {
                for (const direction of ["in", "out"]) { const port = el("button", `desk_map_port desk_map_port_${direction}`); port.type = "button"; port.dataset.mapPort = direction; port.ariaLabel = `${node.name} ${direction === "in" ? text("map_input") : text("map_output")}`; card.append(port) }
            }
            if (!readonly && kind !== "computes") card.append(resizer())
            canvas.append(card); if (node.id === focused) card.focus({ preventScroll: true })
        }
        if (fit_pending) { fit_pending = false; fit_nodes() }
    }
    function resizer(): HTMLElement { const handle = el("button", "desk_map_resize"); handle.type = "button"; handle.ariaLabel = text("map_resize"); handle.append(svg("svg", { viewBox: "0 0 24 24", width: "16", height: "16", "aria-hidden": "true" })); handle.firstElementChild!.append(svg("path", { d: paths.resize, stroke: "currentColor", fill: "none" })); return handle }
    function image_preview(card: HTMLElement, node: Map_Node): void {
        const image = previews.get(node.id)
        if (image) { card.classList.add("desk_map_has_preview"); const preview = el("img", "desk_map_preview"); preview.src = image; preview.alt = ""; card.prepend(preview); return }
        if (pending_previews.has(node.id)) return
        pending_previews.add(node.id)
        const revision = serial
        void preview_file(node.id.slice(5)).then(blob => { if (blob && !signal.aborted && revision === serial) { previews.set(node.id, URL.createObjectURL(blob)); force() } }).catch(() => {})
    }
    function configure(card: HTMLElement, node: Map_Node): void {
        const button = el("button", "desk_map_configure"); button.type = "button"; button.textContent = text("map_configure"); button.setAttribute("aria-expanded", String(config === node.id)); card.append(button)
        button.addEventListener("click", () => {
            config = config === node.id ? "" : node.id
            if (config) source_entry(node.id)?.querySelector<HTMLElement>(":scope > details > summary")?.click()
            force()
        }, { signal })
        if (config !== node.id) return
        const original = source_entry(node.id)?.querySelector<HTMLElement>(":scope > details > .desk_side_item_body"), form = el("div", "desk_map_configuration desk_computes_menu")
        for (const control of original?.querySelectorAll<HTMLInputElement>("input") || []) {
            const label = el("label", "", control.ariaLabel || ""), clone = control.cloneNode(true) as HTMLInputElement; clone.id = ""; clone.value = control.value; clone.checked = control.checked
            clone.addEventListener("change", () => { const actual = [...(source_entry(node.id)?.querySelectorAll<HTMLInputElement>("input") || [])].find(input => input.ariaLabel === clone.ariaLabel); if (actual) { actual.value = clone.value; actual.checked = clone.checked; actual.dispatchEvent(new Event("change", { bubbles: true })) } }, { signal }); label.append(clone); form.append(label)
        }
        card.append(form)
    }
    function source_entry(id: string): HTMLElement | undefined { return [...(page?.querySelectorAll<HTMLElement>("[data-compute-id], [data-router-id]") || [])].find(entry => `entry:${entry.dataset.computeId || entry.dataset.routerId}` === id) }
    function draw_decoration(item: Decoration): void {
        const card = el("div", `desk_map_decoration desk_map_decoration_${item.kind}`); card.tabIndex = 0; card.dataset.mapDecoration = item.id; card.toggleAttribute("data-selected", selected === item.id)
        Object.assign(card.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.width}px`, height: `${item.height}px`, "--decoration-color": item.color })
        if (item.kind === "image" && item.image) { const image = el("img"); image.src = item.image; image.alt = item.text; image.draggable = false; card.append(image) }
        if (item.kind === "text") { const input = el("textarea"); input.value = item.text; input.readOnly = readonly; input.ariaLabel = text("map_annotation"); input.addEventListener("input", () => { item.text = input.value; save_later() }, { signal }); card.append(input) }
        if (!readonly) card.append(resizer()); canvas.append(card)
    }
    let routes = new Map<string, Point[]>()
    function draw_edges(preview?: { from: string, point: Point }): void {
        const previous = canvas.querySelector(".desk_map_edges"); previous?.remove(); routes = new Map()
        if (["files", "chats", "sessions"].includes(kind)) return
        const edges = svg("svg", { class: "desk_map_edges", "aria-label": text("map_connections") })
        const definitions = svg("defs", {}), marker = svg("marker", { id: "desk_map_arrow", markerWidth: "8", markerHeight: "8", refX: "7", refY: "4", orient: "auto", markerUnits: "userSpaceOnUse" }); marker.append(svg("path", { d: "M0 0L8 4L0 8", fill: "none", stroke: "currentColor" })); definitions.append(marker); edges.append(definitions)
        const by_id = new Map(nodes.map(node => [node.id, node]))
        for (const edge of current_graph.edges) {
            const from = by_id.get(edge.from), to = by_id.get(edge.to); if (!from || !to) continue
            const id = `${edge.from}\u2192${edge.to}`, points = connector({ x: from.x + from.width, y: from.y + snap(from.height / 2) }, { x: to.x, y: to.y + snap(to.height / 2) }, document_state.routes[id]); routes.set(id, points)
            edges.append(svg("path", { d: path_data(points), "marker-end": "url(#desk_map_arrow)", "data-map-edge": id }))
            if (edge.text) { const label = svg("text", { x: String(points[0].x + cell), y: String(points[0].y - 6) }); label.textContent = edge.text; edges.append(label) }
            if (!readonly) for (let i = 0; i < points.length - 1; i++) { const a = points[i], b = points[i + 1]; if (a.x === b.x && a.y === b.y) continue; edges.append(svg("path", { d: path_data([a, b]), class: "desk_map_edge_handle", "data-map-route": id, "data-map-segment": String(i), tabindex: "0", role: "slider", "aria-label": text("map_move_connector"), "aria-valuenow": "0" })) }
        }
        if (preview) { const from = by_id.get(preview.from); if (from) edges.append(svg("path", { d: path_data(connector({ x: from.x + from.width, y: from.y + snap(from.height / 2) }, preview.point)), class: "desk_map_pending_edge" })) }
        canvas.prepend(edges)
    }
    type Drag = { pointer: number, start: Point, world: Point, pan: Point, node?: string, decoration?: string, resize?: boolean, original?: { x: number, y: number, width: number, height: number }, from?: string, route?: string, segment?: number, points?: Point[], moved: boolean, activate?: boolean }
    let drag: Drag | null = null
    const world = (event: { clientX: number, clientY: number }): Point => { const rect = surface.getBoundingClientRect(); return { x: snap((event.clientX - rect.left - view.x) / view.scale), y: snap((event.clientY - rect.top - view.y) / view.scale) } }
    surface.addEventListener("pointerdown", event => {
        if (event.button !== 0 || !loaded) return
        const target = event.target as Element, port = target.closest<HTMLElement>("[data-map-port]"), handle = target.closest<SVGElement>("[data-map-route]"), card = target.closest<HTMLElement>("[data-map-id]"), decoration = target.closest<HTMLElement>("[data-map-decoration]"), resize = !!target.closest(".desk_map_resize")
        if (target.closest("input, textarea, select, .desk_map_configuration") || target.closest("button") && !port && !resize || readonly && (card || decoration || handle)) return
        if (port && port.dataset.mapPort !== "out") return
        if (decoration) { selected = decoration.dataset.mapDecoration!; const item = document_state.decorations.find(item => item.id === selected); if (item) color.value = item.color }
        const node = nodes.find(node => node.id === card?.dataset.mapId), item = document_state.decorations.find(item => item.id === decoration?.dataset.mapDecoration)
        drag = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, world: world(event), pan: { x: view.x, y: view.y }, moved: false, node: card?.dataset.mapId, decoration: decoration?.dataset.mapDecoration, resize, original: node || item ? { x: (node || item)!.x, y: (node || item)!.y, width: (node || item)!.width!, height: (node || item)!.height! } : undefined, from: port ? card?.dataset.mapId : undefined, route: handle?.dataset.mapRoute, segment: Number(handle?.dataset.mapSegment), points: handle ? routes.get(handle.dataset.mapRoute!) : undefined }
        drag.activate = !!card?.querySelector("a")?.contains(target)
        if (!drag.activate) event.preventDefault()
        surface.setPointerCapture(event.pointerId)
    }, { signal })
    surface.addEventListener("pointermove", event => {
        if (!drag || drag.pointer !== event.pointerId) return
        const dx = event.clientX - drag.start.x, dy = event.clientY - drag.start.y
        if (Math.abs(dx) + Math.abs(dy) < 4 && !drag.moved) return
        drag.moved = true
        const delta = { x: dx / view.scale, y: dy / view.scale }
        if (drag.from) draw_edges({ from: drag.from, point: world(event) })
        else if (drag.route && drag.points) { document_state.routes[drag.route] = move_segment(drag.points, drag.segment!, delta); draw_edges() }
        else if (drag.original) {
            const original = drag.original, placement = drag.resize ? { x: original.x, y: original.y, width: Math.min(4000, Math.max(cell, snap(original.width + delta.x))), height: Math.min(4000, Math.max(cell, snap(original.height + delta.y))) } : { ...original, x: snap(original.x + delta.x), y: snap(original.y + delta.y) }
            if (drag.node) document_state.positions[drag.node] = placement
            else { const item = document_state.decorations.find(item => item.id === drag!.decoration); if (item) Object.assign(item, placement) }
            force()
        } else { view.x = drag.pan.x + dx; view.y = drag.pan.y + dy; transform() }
    }, { signal })
    function end_drag(event: PointerEvent, cancelled = false): void {
        if (!drag || drag.pointer !== event.pointerId) return
        const finished = drag; drag = null; suppress_click = finished.moved; window.setTimeout(() => { suppress_click = false }, 0)
        if (surface.hasPointerCapture(event.pointerId)) surface.releasePointerCapture(event.pointerId)
        if (!cancelled && !finished.moved && finished.activate) { [...canvas.querySelectorAll<HTMLElement>("[data-map-id]")].find(card => card.dataset.mapId === finished.node)?.querySelector<HTMLAnchorElement>("a")?.click() }
        if (!cancelled && finished.from) {
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-map-port="in"]'), to = target?.closest<HTMLElement>("[data-map-id]")?.dataset.mapId
            if (to && to !== finished.from) { try { if (kind === "computes") page!.dispatchEvent(new CustomEvent("jazu:map-connect", { detail: { from: finished.from, to } })); else if (kind === "windows") connect_flow(finished.from, to, flow.value); else { const edges = document_state.routes; edges[`link:${finished.from}\u2192${to}`] = []; } } catch (error) { report(error) } }
        }
        save_now(); force()
    }
    surface.addEventListener("pointerup", event => end_drag(event), { signal }); surface.addEventListener("pointercancel", event => end_drag(event, true), { signal }); surface.addEventListener("lostpointercapture", event => { if (drag) end_drag(event, true) }, { signal })
    surface.addEventListener("click", event => {
        if (suppress_click) { event.preventDefault(); event.stopPropagation(); return }
        const link = (event.target as Element).closest<HTMLAnchorElement>("a"), id = link?.closest<HTMLElement>("[data-map-id]")?.dataset.mapId, node = nodes.find(node => node.id === id)
        if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
        if (kind === "files" && node?.kind === "folder") { event.preventDefault(); void navigate(node.id.slice(5)); return }
        if (node?.kind === "desktop") { event.preventDefault(); event.stopPropagation(); page!.dispatchEvent(new CustomEvent("jazu:map-open-desktop", { detail: node.id.slice(8) })); return }
        const uri = link.getAttribute("href") || "", match = /^window:(\d+)$/.exec(uri)
        if (match) { event.preventDefault(); const item = state.windows.find(item => item.id === Number(match[1])); if (item) { mode(false); focus_window(item); item.el.focus({ preventScroll: true }) } }
        else if (/^(?:file:\/\/|pid:|im:)/.test(uri)) { event.preventDefault(); mode(false); const existing = state.windows.find(item => `pid:${item.pid}` === uri); if (existing) { focus_window(existing); return }; const item = state.focused || new_window(); if (item) { focus_window(item); void open_source(item, uri) } }
    }, { signal })
    surface.addEventListener("dragstart", event => event.preventDefault(), { signal })
    surface.addEventListener("dblclick", event => { if ((event.target as Element).closest("a, button, input, textarea")) return; (event.target as Element).closest<HTMLElement>("[data-map-id]")?.querySelector<HTMLAnchorElement>("a")?.click() }, { signal })
    surface.addEventListener("wheel", event => { const target = event.target as Element, info = target.closest<HTMLElement>(".desk_map_node_info"); if (target.closest("input, textarea, .desk_map_configuration") || info && info.scrollHeight > info.clientHeight) return; event.preventDefault(); const rect = surface.getBoundingClientRect(); zoom(Math.exp(-Math.max(-100, Math.min(100, event.deltaY)) * .002), event.clientX - rect.left, event.clientY - rect.top) }, { signal, passive: false })
    surface.addEventListener("keydown", event => {
        if ((event.target as Element).closest("input, textarea, select")) return
        const edge = (event.target as Element).closest<SVGElement>("[data-map-route]")
        if (edge && !readonly && event.key.startsWith("Arrow")) { event.preventDefault(); const id = edge.dataset.mapRoute!, points = routes.get(id); if (points) { document_state.routes[id] = move_segment(points, Number(edge.dataset.mapSegment), { x: event.key === "ArrowLeft" ? -cell : event.key === "ArrowRight" ? cell : 0, y: event.key === "ArrowUp" ? -cell : event.key === "ArrowDown" ? cell : 0 }); draw_edges(); canvas.querySelector<SVGElement>("[data-map-route]")?.focus(); save_now() }; return }
        if (event.key === "Delete" && selected && !readonly) { event.preventDefault(); document_state.decorations = document_state.decorations.filter(item => item.id !== selected); selected = ""; force(); save_now(); return }
        const card = (event.target as Element).closest<HTMLElement>("[data-map-id]"), node = nodes.find(node => node.id === card?.dataset.mapId)
        if (node && event.shiftKey && event.key.startsWith("Arrow")) { event.preventDefault(); if (readonly) return; const dx = event.key === "ArrowLeft" ? -cell : event.key === "ArrowRight" ? cell : 0, dy = event.key === "ArrowUp" ? -cell : event.key === "ArrowDown" ? cell : 0; document_state.positions[node.id] = { ...document_state.positions[node.id], x: snap(node.x + dx), y: snap(node.y + dy) }; force(); save_now() }
        else if (event.key === "Enter" && node && event.target === card) { event.preventDefault(); card?.querySelector<HTMLAnchorElement>("a")?.click() }
        else if (["+", "=", "-", "0"].includes(event.key)) { event.preventDefault(); event.key === "0" ? center() : zoom(event.key === "-" ? 1 / 1.2 : 1.2) }
        else if (event.target === surface && event.key.startsWith("Arrow")) { event.preventDefault(); view.x += event.key === "ArrowLeft" ? cell : event.key === "ArrowRight" ? -cell : 0; view.y += event.key === "ArrowUp" ? cell : event.key === "ArrowDown" ? -cell : 0; transform(); save_later() }
    }, { signal })
    function mode(on: boolean): void { const was_hidden = viewport.hidden, visible = on && !!map && kind !== "options"; desk.dataset.displayMode = visible ? "map" : "window"; viewport.hidden = !visible; toggle!.setAttribute("aria-pressed", String(visible)); toggle!.title = toggle!.ariaLabel = text(visible ? "desk_windows" : "desk_map"); arrange(); if (visible && was_hidden && kind === "files") { save_now(); void context() }; render() }
    function sync(): void {
        const tabs = [...side.querySelectorAll<HTMLDetailsElement>(".desk_side_tabs_drop")], index = tabs.findIndex(tab => tab.open), pages = [...side.querySelectorAll<HTMLElement>(":scope > .desk_side_page")]
        pages.forEach((item, i) => { item.hidden = i !== index; item.style.display = i === index ? "block" : "none" })
        const next_page = pages[index] || null, next_map = next_page?.querySelector<HTMLElement>(".desk_map") || null
        if (next_map !== map || next_page !== page) {
            save_now(); map = next_map; page = next_page; config = ""; selected = ""; desktop_scope = ""; file_path = ""
            kind = map?.dataset.mapKind || (page?.dataset.path === "desk:computes" ? "computes" : page?.dataset.path === "desk:windows" ? "windows" : page?.dataset.versionUrl ? "versions" : page?.dataset.path?.startsWith("file:") && map?.hasAttribute("data-map-auto") ? "files" : /people/i.test(page?.dataset.menuName || "") ? "people" : page?.dataset.path === "desk:options" ? "options" : "generic")
            readonly = !!map?.hasAttribute("data-map-readonly") || ["versions", "people"].includes(kind)
            viewport.dataset.mapKind = kind; controls()
            if (map) void context()
        }
        toggle!.disabled = !map || kind === "options"; toggle!.hidden = false; mode(desk.dataset.displayMode === "map")
    }
    toggle.addEventListener("click", () => { mode(desk.dataset.displayMode !== "map"); if (matchMedia("(orientation: portrait)").matches) document.getElementById("head_menu")?.removeAttribute("open") }, { signal })
    document.addEventListener("jazu:map-desktop-opened", event => { const detail = (event as CustomEvent<{ id: string, name: string }>).detail; desktop_scope = detail.id; desktop_name = detail.name; void context().then(() => mode(true)) }, { signal })
    document.addEventListener("jazu:desk:change", () => { if (!drag) render() }, { signal })
    document.addEventListener("jazu:fs:changed", event => { if ((kind === "files" && !viewport.hidden || map?.dataset.mapStorage && (event as CustomEvent<{ compute?: boolean }>).detail?.compute) && !drag) { save_now(); void context() } }, { signal })
    document.addEventListener("jazu:account-home", () => { save_now(); file_path = ""; void context() }, { signal })
    const observer = new MutationObserver(sync); observer.observe(side, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open"] })
    const unsubscribe = subscribe_processes(render)
    desk.setAttribute("data-map-ready", ""); sync(); if (desk.hasAttribute("data-map-initial")) mode(true)
    return { mode, refresh: render, dispose() { save_now(); serial++; clearTimeout(save_timer); abort.abort(); observer.disconnect(); unsubscribe(); disconnect_processes(); for (const url of previews.values()) URL.revokeObjectURL(url); viewport.remove(); desk.removeAttribute("data-map-ready") } }
}
function safe_link(link: string): string { try { return ["http:", "https:", "file:", "window:", "pid:", "im:", "desktop:"].includes(new URL(link, location.href).protocol) || link.startsWith("#") ? link : "#" } catch { return "#" } }
