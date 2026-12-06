import { node_paint } from "./paint.ts"
import { alignments, paint_text, read_text, text_alignment } from "./text.ts"
import { unsaved_maps } from "./unsaved.ts"
import { paint_corners } from "./corners.ts"
/** Menu-specific map workspace. World coordinates and persisted documents never depend on viewport size. */
import { state, text, arrange, focus_window, new_window } from "../../index.ts"
import { open_source } from "../../window/index.ts"
import { filesystem_initialized, fs_root, is_shared_filesystem } from "../../fs/opfs.ts"
import { account_identity } from "../../fs/account.ts"
import { subscribe_processes } from "../../kernel/process.ts"
import { map_image_icon } from "../../../shared/content/tags/map.ts"
import { place_nodes, zoom_at, type Map_Graph, type Map_Node } from "./model.ts"
import { cell, snap, connector_cell, snap_connector, connector, path_data, move_segment, move_endpoint, elbow_bounds, elbow_points, orthogonal, resize_rectangle, type Point } from "./geometry.ts"
import { empty_document, decoration_color, decoration_background, next_endpoint_style, type Map_Document, type Decoration } from "./document.ts"
import { map_storage, type Map_Storage } from "./storage.ts"
import { directory_graph, preview_file, root_layout } from "./directory.ts"
import { marquee_bounds, intersects_selection, selection_delta, type Selection_Item } from "./selection.ts"
import { place_directory } from "./placement.ts"
import { directory_preview, read_directory_preview, type Directory_Preview } from "./previews.ts"
import { elbow_drawing, elbow_path } from "./elbow.ts"
import { connect_flow, process_connections, disconnect_processes } from "./connections.ts"

const svg_ns = "http://www.w3.org/2000/svg"
function el<K extends keyof HTMLElementTagNameMap>(tag: K, name = "", value = ""): HTMLElementTagNameMap[K] { const node = document.createElement(tag); node.className = name; node.textContent = value; return node }
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string>): SVGElementTagNameMap[K] { const node = document.createElementNS(svg_ns, tag); for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value); return node }
const paths: Record<string, string> = { color: "M4 20l7-16h2l7 16M7 14h10M4 23h16", border: "M4 4h16v16H4zM8 8h8v8H8z", fill: "M4 12l8-8 8 8-8 8zM4 12h16", align: "M4 5h16M7 10h10M4 15h16M7 20h10", style: "M5 5h14M12 5v15M8 20h8M17 14l3 6", edit: "M4 16l12-12 4 4L8 20H4zM13 7l4 4", view: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0", out: "M5 12h14", in: "M5 12h14M12 5v14", reset: "M3 10a9 9 0 1 1 2 8M3 3v7h7", text: "M4 5h16M12 5v15M8 20h8", elbow: "M3 5h9v14h9M17 15l4 4-4 4", rectangle: "M3 5h18v14H3z", image: "M3 3h18v18H3zM3 16l6-6 5 5 3-3 4 4M15 7h1", delete: "M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15", settings: "M4 5h16M4 12h16M4 19h16M8 2v6M16 9v6M9 16v6", eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0", resize: "M8 20l12-12M14 20l6-6" }
type Sized = Map_Node & { x: number, y: number, width: number, height: number }
type Hooks = { graph(map: HTMLElement, page: HTMLElement): Map_Graph }

export function map_workspace(desk: HTMLElement, hooks: Hooks): { dispose(): void, mode(on: boolean): void, refresh(): void } {
    const side = desk.querySelector<HTMLElement>(".desk_side")!, toggle = side?.querySelector<HTMLButtonElement>(".desk_side_mode")
    if (!side || !toggle) return { dispose() {}, mode() {}, refresh() {} }
    const abort = new AbortController(), signal = abort.signal
    const viewport = el("section", "desk_map_view"), surface = el("div", "desk_map_surface"), canvas = el("div", "desk_map_canvas"), grid = el("div", "desk_map_grid"), axes = el("div", "desk_map_axes"), tools = el("div", "desk_map_tools"), crumbs = el("nav", "desk_map_breadcrumbs"), status = el("p", "desk_map_status")
    viewport.id = "desk_map_view"; viewport.hidden = true; viewport.setAttribute("aria-label", text("desk_map")); surface.tabIndex = 0; surface.setAttribute("aria-label", text("desk_map")); crumbs.setAttribute("aria-label", text("map_directory")); status.setAttribute("role", "status")
    axes.setAttribute("aria-hidden", "true"); surface.append(grid, axes, canvas); viewport.append(surface, crumbs, tools, status); desk.append(viewport); toggle.setAttribute("aria-controls", viewport.id)
    let map: HTMLElement | null = null, page: HTMLElement | null = null, kind = "generic", readonly = false, loaded = false, serial = 0, graph_key = "", storage: Map_Storage | null = null, document_state = empty_document()
    let editing = false, camera_dirty = false, focused_node = "", pending_image = "", image_revision = 0
    let text_range: Range | null = null
    let view = { x: 0, y: 0, scale: 1 }, file_path = "", desktop_scope = "", desktop_name = "", config = "", selected = "", suppress_click = false
    let files_graph: Map_Graph = { nodes: [], edges: [] }, nodes: Sized[] = [], current_graph: Map_Graph = { nodes: [], edges: [] }, directory_handle: import("../../fs/opfs.ts").dir_handle | undefined
    let clean_state = "", pending_state = "", pending_revision = ""
    const failed_saves = new Map<string, { owner: string, target: Map_Storage, snapshot: Map_Document, signature: string, json: string, revision: string }>(), save_ids = new WeakMap<Map_Storage, string>()
    const signature = () => JSON.stringify({ ...document_state, ...(camera_dirty ? { view: { ...view } } : {}) })
    let saving: Promise<void> = Promise.resolve(), save_timer = 0, fit_pending = false, root_fit_pending = false
    const selection = new Set<string>()
    let selection_status = ""
    const previews = new Map<string, { url: string, mime: string, text?: string }>(), pending_previews = new Set<string>(), directory_previews = new Map<string, Promise<Directory_Preview>>()
    let drawing: false | "rectangle" | "elbow" | "text" | "image" = false
    const directory_key = (path: string) => `${location.pathname}:${page?.dataset.path || page?.dataset.menuName}:${desk.dataset.compute || "vfs"}:${path}`
    const decorative_controls: HTMLElement[] = []
    const report = (error: unknown) => { if (!signal.aborted) status.textContent = error instanceof Error ? error.message : String(error) }
    function tool(action: string, label: string, run: () => void): HTMLButtonElement {
        const button = el("button", "desk_map_tool"); button.type = "button"; button.dataset.mapAction = action; button.title = button.ariaLabel = text(label)
        button.append(svg("svg", { viewBox: "0 0 24 24", width: "20", height: "20", "aria-hidden": "true" })); button.firstElementChild!.append(svg("path", { d: paths[action] || paths.settings, fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round" }))
        button.addEventListener("click", run, { signal }); tools.append(button); return button
    }
    const transform = () => {
        canvas.style.transform = editing ? `translate(${view.x}px, ${view.y}px) scale(${view.scale})` : "none"
        if (editing) { canvas.style.width = ""; canvas.style.height = "" }
        else {
            const boxes = [...nodes, ...document_state.decorations, ...[...routes.values()].flat().map(point => ({ ...point, width: 1, height: 1 }))]
            canvas.style.width = `${Math.max(surface.clientWidth, ...boxes.map(box => Math.max(0, box.x + (box.width || cell) + 1)))}px`
            canvas.style.height = `${Math.max(surface.clientHeight, ...boxes.map(box => Math.max(0, box.y + (box.height || cell) + 1)))}px`
        }
        grid.style.backgroundSize = `${cell * view.scale}px ${cell * view.scale}px`; grid.style.backgroundPosition = `${view.x}px ${view.y}px`
        axes.style.setProperty("--map-origin-x", `${view.x}px`); axes.style.setProperty("--map-origin-y", `${view.y}px`)
    }
    const zoom = (factor: number, x = surface.clientWidth / 2, y = surface.clientHeight / 2) => { if (!editing) return; camera_dirty = true; view = zoom_at(view, factor, x, y); transform(); save_later() }
    function save_now(): void {
        clearTimeout(save_timer)
        if (!loaded || readonly || !editing || !storage || drag) return
        const next = signature()
        if (next === pending_state || !pending_state && next === clean_state) return
        pending_state = next
        const revision = pending_revision = crypto.randomUUID()
        if (camera_dirty) document_state.view = { ...view }
        const target = storage, snapshot = structuredClone(document_state)
        const owner = target.account, label = kind === "files" ? file_path : page?.dataset.menuName || kind
        let id = save_ids.get(target); if (!id) { id = crypto.randomUUID(); save_ids.set(target, id) }
        const token = id
        let json: string
        try { json = target.serialize(snapshot) } catch { json = JSON.stringify(snapshot) }
        unsaved_maps(owner).put({ id: token, label, json, revision }); recovery_controls()
        saving = saving.catch(() => {}).then(async () => {
            try {
                await target.write(snapshot)
                failed_saves.delete(token); unsaved_maps(owner).remove(token, json, revision)
                if (storage === target) { clean_state = next; if (pending_revision === revision) { pending_state = ""; pending_revision = "" } }
            } catch (error) {
                failed_saves.set(token, { owner, target, snapshot, signature: next, json, revision })
                if (storage === target && pending_revision === revision) { pending_state = ""; pending_revision = "" }
                report(error)
            }
            recovery_controls()
        })
    }
    function save_later(): void { clearTimeout(save_timer); save_timer = window.setTimeout(save_now, 180); recovery_controls() }
    function fit_nodes(): void {
        if (!nodes.length) { view = { x: 0, y: 0, scale: 1 }; transform(); return }
        const left = Math.min(...nodes.map(node => node.x)), top = Math.min(...nodes.map(node => node.y)), right = Math.max(...nodes.map(node => node.x + node.width)), bottom = Math.max(...nodes.map(node => node.y + node.height))
        const scale = Math.max(.2, Math.min(1, (surface.clientWidth - 80) / Math.max(cell, right - left), (surface.clientHeight - 100) / Math.max(cell, bottom - top)))
        view = { x: 40 - left * scale, y: 40 - top * scale, scale }; transform()
    }
    function fit_root(): void {
        const boxes = [...nodes, ...document_state.decorations], left = Math.min(0, ...boxes.map(box => box.x)), top = Math.min(0, ...boxes.map(box => box.y)), right = Math.max(1040, ...boxes.map(box => box.x + (box.width || cell))), bottom = Math.max(440, ...boxes.map(box => box.y + (box.height || cell)))
        const scale = Math.max(.2, Math.min(1, (surface.clientWidth - 80) / (right - left), (surface.clientHeight - 80) / (bottom - top)))
        view = { x: 40 - left * scale, y: 40 - top * scale, scale }; transform()
    }
    function center(): void { camera_dirty = true; if (kind === "files" && file_path === "/") fit_root(); else if (["windows", "computes"].includes(kind)) fit_nodes(); else { view = { x: 0, y: 0, scale: 1 }; transform() }; save_later() }
    tool("out", "map_zoom_out", () => zoom(1 / 1.2)); tool("in", "map_zoom_in", () => zoom(1.2)); tool("reset", "map_reset", center)
    const retry_save = tool("retry_save", "map_retry_save", () => {
        const owner = account_identity().email
        saving = saving.catch(() => {}).then(async () => {
            for (const [id, entry] of failed_saves) if (entry.owner === owner) {
                try { await entry.target.write(entry.snapshot); failed_saves.delete(id); unsaved_maps(owner).remove(id, entry.json, entry.revision)
                    if (storage === entry.target && !pending_state) { clean_state = entry.signature; pending_state = "" }
                }
                catch (error) { report(error) }
            }
            recovery_controls()
        })
    })
    const download_unsaved = tool("download_unsaved", "map_download_unsaved", () => {
        for (const item of unsaved_maps(account_identity().email).read()) {
            const url = URL.createObjectURL(new Blob([item.json], { type: "application/json" })), link = el("a")
            link.href = url; link.download = `${item.label.replace(/[^a-z0-9_-]+/gi, "_") || "desktop"}-${item.id}.json`; link.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1000)
        }
    })
    function recovery_controls(): void {
        const owner = account_identity().email, recoverable = unsaved_maps(owner).read().length > 0, failed = [...failed_saves.values()].some(entry => entry.owner === owner)
        retry_save.hidden = !editing || !failed; download_unsaved.hidden = !editing || !recoverable
        const busy = !!pending_state || editing && !readonly && loaded && signature() !== clean_state || [...failed_saves.values()].some(entry => entry.target === storage)
        view_button.disabled = !!busy; view_button.setAttribute("aria-busy", String(!!busy)); save_badge.hidden = !busy
        recovery_tools.hidden = !editing || !(failed || recoverable && !pending_state)
    }
    window.addEventListener("beforeunload", event => { save_now(); if (unsaved_maps(account_identity().email).read().length || pending_state) { event.preventDefault(); event.returnValue = "" } }, { signal })
    const center_point = () => ({ x: snap((surface.clientWidth / 2 - view.x) / view.scale), y: snap((surface.clientHeight / 2 - view.y) / view.scale) })
    function add_decoration(type: Decoration["kind"], image?: string, bounds?: { x: number, y: number, width: number, height: number, reverse_x?: boolean, reverse_y?: boolean }): void {
        if (readonly || !editing || !loaded) return
        if (document_state.decorations.length >= 100) return report(new Error(text("map_decoration_limit")))
        const point = center_point(), decoration: Decoration = { id: crypto.randomUUID(), kind: type, ...point, width: type === "text" ? 160 : 240, height: type === "text" ? 80 : 160, text: type === "text" ? text("map_new_text") : "", color: "primary", border: type === "rectangle" ? "primary" : "none", fill: false, ...(image ? { image } : {}), ...bounds }
        clear_selection(); document_state.decorations.push(decoration); selected = decoration.id; force(); save_now()
        if (type === "text") canvas.querySelector<HTMLElement>(`[data-map-decoration="${decoration.id}"] .desk_map_text`)?.focus()
    }
    const drawing_tools = new Map<string, HTMLButtonElement>()
    for (const type of ["rectangle", "elbow", "text"] as const) {
        const button = tool(type, `map_add_${type}`, () => { const on = drawing !== type; stop_drawing(); drawing = on ? type : false; if (on) clear_selection(); update_drawing() })
        button.setAttribute("aria-pressed", "false"); drawing_tools.set(type, button); decorative_controls.push(button)
    }
    function update_drawing(): void { viewport.toggleAttribute("data-map-drawing", !!drawing); for (const [type, button] of drawing_tools) button.setAttribute("aria-pressed", String(drawing === type)) }
    function stop_drawing(): void { image_revision++; image_tool?.setAttribute("aria-busy", "false"); if (drag?.draw) { const pointer = drag.pointer; drag = null; if (surface.hasPointerCapture(pointer)) surface.releasePointerCapture(pointer) }; drawing = false; update_drawing(); canvas.querySelector(".desk_map_draft")?.remove() }
    function color_value(value: string): string { return /^#[a-f\d]{6}$/i.test(value) ? value : "#56b7c7" }
    const image_input = el("input"); image_input.type = "file"; image_input.accept = "image/png,image/jpeg,image/webp,image/gif"; image_input.hidden = true; tools.append(image_input)
    const image_tool = tool("image", "map_add_image", () => {
        if (drawing === "image") { stop_drawing(); return }
        stop_drawing(); pending_image = ""; drawing = "image"; clear_selection(); update_drawing(); image_tool.setAttribute("aria-busy", "true"); image_input.click()
    }); image_tool.setAttribute("aria-pressed", "false"); drawing_tools.set("image", image_tool); decorative_controls.push(image_tool)
    image_input.addEventListener("cancel", stop_drawing, { signal })
    image_input.addEventListener("change", () => {
        const file = image_input.files?.[0]; image_input.value = ""; if (!file) { stop_drawing(); return }
        if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type) || file.size > 5e6) { stop_drawing(); return report(new Error(text("map_image_limit"))) }
        const revision = serial, request = ++image_revision, reader = new FileReader()
        reader.onload = () => { if (!signal.aborted && revision === serial && request === image_revision && editing && drawing === "image") { pending_image = String(reader.result); image_tool.setAttribute("aria-busy", "false") } }
        reader.onerror = () => { if (request === image_revision) { stop_drawing(); report(reader.error || new Error(text("map_image_limit"))) } }; reader.readAsDataURL(file)
    }, { signal })
    const color = el("input", "desk_map_color"); color.type = "color"; color.value = "#56b7c7"; color.ariaLabel = text("map_color")
    const foreground = el("select"); foreground.ariaLabel = text("map_color"); for (const value of ["primary", "custom"]) foreground.append(new Option(text(value === "primary" ? "map_paint_auto" : "map_paint_custom"), value))
    foreground.addEventListener("change", () => { const item = focused_decoration(); if (item) { item.color = foreground.value === "primary" ? "primary" : color.value; force(); save_later() } }, { signal })
    color.ariaLabel = `${text("map_color")} (${text("map_paint_custom")})`
    color.addEventListener("input", () => { const item = focused_decoration(); if (item) { item.color = color.value; force(); save_later() } }, { signal })
    const fill = el("select", "desk_map_fill"); fill.ariaLabel = text("map_fill")
    const fill_color = el("input", "desk_map_color"); fill_color.type = "color"; fill_color.value = "#56b7c7"; fill_color.ariaLabel = text("map_fill_color")
    const border = el("select", "desk_map_border"); border.ariaLabel = text("map_border")
    const border_color = el("input", "desk_map_color"); border_color.type = "color"; border_color.value = "#56b7c7"; border_color.ariaLabel = text("map_border_color")
    for (const control of [fill, border]) for (const value of ["primary", "none", "custom"]) control.append(new Option(text(value === "primary" ? "map_paint_auto" : value === "none" ? "map_paint_none" : "map_paint_custom"), value))
    function focused_decoration(): Decoration | undefined { return document_state.decorations.find(item => item.id === selected) }
    function style_target() {
        const item = focused_decoration(); if (item) return item
        const node = nodes.find(node => node.id === focused_node)
        if (node) return document_state.positions[node.id] ||= { x: node.x, y: node.y, width: node.width, height: node.height }
    }
    function change_paint(property: "border" | "background", value: string) {
        if (!editing || readonly) return
        const item = style_target(); if (!item) return
        item[property] = value
        const decoration = focused_decoration(); if (property === "background" && decoration) decoration.fill = value !== "none"
        force(); save_later()
    }
    border.addEventListener("change", () => change_paint("border", border.value === "custom" ? border_color.value : border.value), { signal })
    border_color.addEventListener("input", () => change_paint("border", border_color.value), { signal })
    fill.addEventListener("change", () => change_paint("background", fill.value === "custom" ? fill_color.value : fill.value), { signal })
    fill_color.addEventListener("input", () => change_paint("background", fill_color.value), { signal })
    function delete_decoration(): void { if (!editing || readonly || !focused_decoration()) return; document_state.decorations = document_state.decorations.filter(item => item.id !== selected); selected = ""; text_range = null; clear_selection(); force(); save_now(); surface.focus({ preventScroll: true }) }
    const delete_tool = tool("delete", "map_delete_decoration", delete_decoration)
    const flow = el("select", "desk_map_flow"); flow.ariaLabel = text("map_flow_kind"); for (const name of ["clone", "convert", "compare"]) flow.append(new Option(text(`map_flow_${name}`), name))
    const edit_button = tool("edit", "map_edit", () => set_editing(true)), view_button = tool("view", "map_view", () => { save_now(); recovery_controls(); if (!view_button.disabled) set_editing(false) })
    const save_badge = el("span", "desk_map_save_badge"); save_badge.ariaLabel = text("map_saving"); save_badge.setAttribute("role", "status"); save_badge.hidden = true; view_button.append(save_badge)
    function group(name: string) { const host = el("div", "desk_map_tool_group"); host.setAttribute("role", "group"); host.ariaLabel = text(name); tools.append(host); return host }
    const viewport_tools = group("map_tools_viewport"), new_tools = group("map_tools_new"), focus_tools = group("map_tools_focus"), recovery_tools = group("map_tools_recovery"), mode_tools = group("map_tools_mode")
    viewport_tools.append(...["out", "in", "reset"].map(action => tools.querySelector<HTMLElement>(`[data-map-action="${action}"]`)!))
    new_tools.append(...drawing_tools.values(), flow)
    function control_icon(name: string): SVGSVGElement { const icon = svg("svg", { viewBox: "0 0 24 24", width: "20", height: "20", "aria-hidden": "true" }); icon.append(svg("path", { d: paths[name], fill: "none", stroke: "currentColor", "stroke-width": "1.7", "stroke-linecap": "round", "stroke-linejoin": "round" })); return icon }
    function paint_field(label: string, icon: string, ...children: HTMLElement[]) { const field = el("label", "desk_map_paint_field"); field.title = text(label); field.append(control_icon(icon), ...children); focus_tools.append(field); return field }
    const color_field = paint_field("map_color", "color", foreground, color), border_field = paint_field("map_border", "border", border, border_color), fill_field = paint_field("map_fill", "fill", fill, fill_color)
    recovery_tools.append(retry_save, download_unsaved); recovery_tools.classList.add("desk_map_recovery"); const feedback = el("div", "desk_map_feedback"); feedback.append(status, recovery_tools); viewport.append(feedback); mode_tools.append(view_button)
    const alignment = el("details", "desk_map_text_options"), align_summary = el("summary", "desk_map_tool"), align_grid = el("div", "desk_map_alignment_grid"); align_summary.title = align_summary.ariaLabel = text("map_text_align"); align_summary.append(control_icon("align")); alignment.append(align_summary, align_grid)
    for (const value of alignments) { const button = el("button", "", value.toUpperCase()); button.type = "button"; button.dataset.mapAlign = value; button.ariaLabel = `${text("map_text_align")} ${value.toUpperCase()}`; button.addEventListener("click", () => { const item = focused_decoration(); if (item?.kind === "text") { item.align = value; force(); save_later() } }, { signal }); align_grid.append(button) }
    const text_styles = el("details", "desk_map_text_options"), style_summary = el("summary", "desk_map_tool"), style_panel = el("div", "desk_map_style_panel"); style_summary.title = style_summary.ariaLabel = text("map_text_style"); style_summary.append(control_icon("style")); text_styles.append(style_summary, style_panel)
    const style_buttons = new Map<string, HTMLButtonElement>()
    for (const [command, label, glyph] of [["bold", "map_text_bold", "B"], ["italic", "map_text_italic", "I"], ["underline", "map_text_underline", "U"]]) {
        const button = el("button", "", glyph); button.type = "button"; button.ariaLabel = text(label); button.dataset.mapTextStyle = command; button.setAttribute("aria-pressed", "false")
        button.addEventListener("pointerdown", event => event.preventDefault(), { signal }); button.addEventListener("click", () => format_text(command, true), { signal }); style_panel.append(button); style_buttons.set(command, button)
    }
    focus_tools.append(alignment, text_styles, delete_tool)
    function focus_controls(): void {
        const item = focused_decoration(), at = item || document_state.positions[focused_node], has_focus = !!item || nodes.some(node => node.id === focused_node)
        focus_tools.hidden = !editing || readonly || !has_focus
        const paint_value = (value?: string) => value === "none" ? "none" : value && value !== "primary" ? "custom" : "primary"
        border.value = paint_value(at?.border); border_color.hidden = border.value !== "custom"; border_color.value = color_value(at?.border || "primary")
        fill.value = item ? item.background ? paint_value(item.background) : item.fill ? "custom" : "none" : paint_value(at?.background)
        fill_color.hidden = fill.value !== "custom"; fill_color.value = color_value(at?.background || item?.color || "primary")
        color_field.hidden = !item || !["text", "elbow"].includes(item.kind); foreground.value = paint_value(item?.color); color.hidden = foreground.value !== "custom"; color.value = color_value(item?.color || "primary")
        border_field.hidden = fill_field.hidden = !has_focus || item?.kind === "elbow"; if (item?.kind === "elbow") border_color.hidden = fill_color.hidden = true
        alignment.hidden = text_styles.hidden = item?.kind !== "text"; delete_tool.disabled = !item; flow.hidden = kind !== "windows" || readonly
        for (const button of align_grid.querySelectorAll<HTMLButtonElement>("button")) button.setAttribute("aria-pressed", String(button.dataset.mapAlign === (item?.align || "nw")))
    }
    function controls(): void {
        viewport.toggleAttribute("data-map-readonly", readonly); viewport.toggleAttribute("data-map-editing", editing)
        edit_button.hidden = editing; edit_button.disabled = !loaded
        viewport_tools.hidden = mode_tools.hidden = !editing; new_tools.hidden = !editing || readonly
        focus_controls(); recovery_controls()
    }
    function set_editing(on: boolean): void {
        if (on && !loaded || !on && view_button.disabled) return
        if (drag) end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true)
        stop_drawing(); clear_selection(); selected = focused_node = config = ""; text_range = null; if (on) { camera_dirty = false; view = { x: -surface.scrollLeft, y: -surface.scrollTop, scale: 1 }; fit_pending = root_fit_pending = false }; editing = on; surface.scrollLeft = surface.scrollTop = 0; controls(); force(); transform()
    }
    function update_text(item: Decoration, editor: HTMLElement): void {
        const runs = read_text(editor); let left = 4000
        for (const run of runs) { const value = run.text.slice(0, left); left -= value.length; run.text = value }
        item.text = runs.map(run => run.text).join("")
        if (runs.some(run => run.bold || run.italic || run.underline)) item.runs = runs.filter(run => run.text); else delete item.runs
        if ((editor.textContent || "").length > 4000) paint_text(editor, item)
        save_later(); focus_controls()
    }
    function format_text(command: string, whole: boolean): void {
        const item = focused_decoration(); if (!editing || readonly || item?.kind !== "text") return
        const editor = [...canvas.querySelectorAll<HTMLElement>("[data-map-text-id]")].find(node => node.dataset.mapTextId === item.id); if (!editor) return
        editor.focus({ preventScroll: true }); const selection = window.getSelection(); if (!selection) return
        if ((!selection.rangeCount || !editor.contains(selection.anchorNode) || !editor.contains(selection.focusNode)) && text_range && editor.contains(text_range.commonAncestorContainer)) { selection.removeAllRanges(); selection.addRange(text_range) }
        if (whole && (!selection.rangeCount || selection.isCollapsed || !editor.contains(selection.anchorNode))) { const range = document.createRange(); range.selectNodeContents(editor); selection.removeAllRanges(); selection.addRange(range) }
        document.execCommand(command, false); update_text(item, editor)
        if (selection.rangeCount) text_range = selection.getRangeAt(0).cloneRange()
        for (const [name, button] of style_buttons) button.setAttribute("aria-pressed", String(document.queryCommandState(name)))
    }
    document.addEventListener("selectionchange", () => {
        const selection = window.getSelection(); if (!selection?.rangeCount) return
        const node = selection.anchorNode?.nodeType === 1 ? selection.anchorNode as Element : selection.anchorNode?.parentElement, editor = node?.closest<HTMLElement>("[data-map-text-id]")
        if (editor && canvas.contains(editor)) { text_range = selection.getRangeAt(0).cloneRange(); for (const [name, button] of style_buttons) button.setAttribute("aria-pressed", String(document.queryCommandState(name))) }
    }, { signal })

    function breadcrumbs(): void {
        crumbs.replaceChildren()
        const item = (name: string, run: () => void) => { const button = el("button", "", name); button.type = "button"; button.addEventListener("click", run, { signal }); crumbs.append(button) }
        if (kind === "files") {
            item("/", () => { void navigate("/") })
            let prefix = ""
            for (const name of file_path.split("/").filter(Boolean)) { prefix += "/" + name; const path = prefix; item(name + "/", () => { void navigate(path) }) }
        } else if (kind === "windows") { item(text("map_desktops"), () => { desktop_scope = ""; desktop_name = ""; void context() }); if (desktop_scope) { crumbs.append(el("span", "", "/")); item(desktop_name, () => {}) } }
        else crumbs.append(el("span", "", page?.dataset.menuName || text("desk_map")))
    }
    async function navigate(path: string, origin?: HTMLElement): Promise<void> {
        save_now()
        const previous_path = file_path, returning = path !== file_path && (path === "/" || file_path.startsWith(path + "/"))
        const target = origin || [...canvas.querySelectorAll<HTMLElement>("[data-map-id]")].find(node => node.dataset.mapId === `file:${path}`)
        const viewport_rect = surface.getBoundingClientRect(), target_rect = target?.getBoundingClientRect()
        const point = target_rect ? { x: target_rect.x + target_rect.width / 2 - viewport_rect.x, y: target_rect.y + target_rect.height / 2 - viewport_rect.y } : { x: surface.clientWidth / 2, y: surface.clientHeight / 2 }
        const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches
        viewport.dataset.mapTransitionX = String(point.x); viewport.dataset.mapTransitionY = String(point.y)
        if (!reduced) await surface.animate([{ transform: "none", opacity: 1, transformOrigin: `${point.x}px ${point.y}px` }, { transform: returning ? "scale(.65)" : `translate(${surface.clientWidth / 2 - point.x}px,${surface.clientHeight / 2 - point.y}px) scale(1.8)`, transformOrigin: `${point.x}px ${point.y}px`, opacity: 0 }], { duration: 200, easing: "ease-in", fill: "forwards" }).finished.catch(() => {})
        if (signal.aborted) return
        file_path = path; await context()
        surface.getAnimations().forEach(animation => animation.cancel())
        if (!reduced && !signal.aborted) {
            const child_path = (path === "/" ? "" : path) + "/" + previous_path.slice(path === "/" ? 1 : path.length + 1).split("/")[0]
            const child = returning ? [...canvas.querySelectorAll<HTMLElement>("[data-map-id]")].find(node => node.dataset.mapId === `file:${child_path}`)?.getBoundingClientRect() : undefined
            const x = child ? child.x + child.width / 2 - viewport_rect.x : surface.clientWidth / 2, y = child ? child.y + child.height / 2 - viewport_rect.y : surface.clientHeight / 2
            surface.animate([{ opacity: 0, transform: child ? `translate(${surface.clientWidth / 2 - x}px,${surface.clientHeight / 2 - y}px) scale(1.8)` : "scale(.65)", transformOrigin: `${x}px ${y}px` }, { opacity: 1, transform: "none", transformOrigin: `${x}px ${y}px` }], { duration: 220, easing: "ease-out" })
        }
    }

    async function context(): Promise<void> {
        if (drag) end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true)
        save_now()
        const flush = saving
        clear_selection()
        clearTimeout(save_timer)
        const revision = ++serial
        readonly = !!map?.hasAttribute("data-map-readonly") || ["versions", "people"].includes(kind); controls()
        for (const preview of previews.values()) URL.revokeObjectURL(preview.url); previews.clear(); pending_previews.clear(); directory_previews.clear()
        stop_drawing(); selected = focused_node = ""; text_range = null; surface.scrollLeft = surface.scrollTop = 0; loaded = false; storage = null; status.textContent = ""; document_state = empty_document(); view = { x: 0, y: 0, scale: 1 }; graph_key = ""; transform(); breadcrumbs()
        try {
            await filesystem_initialized(); await flush; if (revision !== serial || signal.aborted) return
            const root = fs_root(), root_handle = root?.handle
            let shared_root = false, directory_readonly = false
            directory_handle = undefined
            if (kind === "files") { if (!file_path) file_path = is_shared_filesystem() ? account_identity().home : "/"; const result = await directory_graph(file_path); if (revision !== serial || signal.aborted) return; files_graph = result.graph; directory_handle = result.directory; shared_root = result.shared_root; directory_readonly = result.readonly }
            const menu_index = [...side.querySelectorAll<HTMLElement>(":scope > .desk_side_page")].indexOf(page!), menu_key = page?.dataset.path || page?.dataset.menuName || String(menu_index)
            const key = `${location.pathname}:${menu_key}:${desk.dataset.compute || "vfs"}:${kind === "files" ? file_path : desktop_scope}`
            const target = await map_storage(key, directory_handle, map?.dataset.mapStorage, kind === "files" ? file_path : undefined, directory_readonly)
            await saving
            const stored = ["versions", "people"].includes(kind) ? empty_document() : await target.read()
            if (revision !== serial || signal.aborted || root !== fs_root() || root_handle !== fs_root()?.handle) return
            if (target.readonly) { readonly = true; controls() }
            const root_seeded = kind === "files" && shared_root && !target.exists && root_layout(stored, files_graph)
            if (kind === "files") place_directory(files_graph, stored)
            storage = target; document_state = stored; camera_dirty = false; view = stored.view || view; fit_pending = !stored.view && ["windows", "computes"].includes(kind); root_fit_pending = !!root_seeded && !stored.view; loaded = true; transform(); breadcrumbs(); force(); clean_state = signature(); pending_state = ""; pending_revision = ""; controls(); transform(); recovery_controls()
        } catch (error) { if (revision === serial && !signal.aborted) { loaded = true; readonly = true; controls(); report(error); force() } }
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
        const chosen = document_state.decorations.find(item => item.id === selected)
        focus_controls()
        if (graph_key && (document.activeElement?.closest('.desk_map_text[contenteditable="true"]') || text_range?.commonAncestorContainer.isConnected && focus_tools.contains(document.activeElement))) return
        const graph_value = graph(); current_graph = graph_value
        const key = JSON.stringify([graph_value, document_state.positions, document_state.routes, document_state.decorations, config, selected, focused_node, editing, readonly])
        if (key === graph_key) return
        graph_key = key
        const focused = (document.activeElement as HTMLElement)?.closest<HTMLElement>("[data-map-id]")?.dataset.mapId
        nodes = place_nodes(graph_value, map.dataset.mapLayout || (kind === "people" ? "tree" : "graph")).map(node => {
            const width = kind === "computes" ? cell * 4 : kind === "versions" ? cell * 6 : kind === "overview" || kind === "windows" && node.kind !== "desktop" ? cell * 5 : cell * 4
            const height = kind === "computes" || kind === "overview" ? cell * 3 : kind === "versions" || kind === "windows" && node.kind !== "desktop" || kind === "generic" && node.info ? cell * 2 : cell
            const at = document_state.positions[node.id]
            return Object.assign({ ...node, x: snap(node.x), y: snap(node.y), width, height }, at)
        })
        canvas.replaceChildren()
        for (const decoration of document_state.decorations) draw_decoration(decoration)
        draw_edges()
        for (const node of nodes) {
            const card = el("div", "desk_map_node"); card.tabIndex = 0; card.ariaLabel = node.name; card.dataset.mapId = node.id; card.dataset.mapNodeKind = node.kind || "resource"; card.toggleAttribute("data-active", !!node.active); card.toggleAttribute("data-hidden-resource", !!node.hidden); card.toggleAttribute("data-map-compact", node.width <= cell && node.height <= cell); card.toggleAttribute("data-map-narrow", node.width <= cell)
            Object.assign(card.style, { left: `${node.x}px`, top: `${node.y}px`, width: `${node.width}px`, height: `${node.height}px` })
            node_paint(card, document_state.positions[node.id]); card.toggleAttribute("data-map-focused", editing && node.id === focused_node)
            card.style.setProperty("--map-port-y", `${snap_connector(node.height / 2)}px`)
            card.addEventListener("focus", () => { if (editing) { focused_node = node.id; selected = ""; focus_controls(); for (const item of canvas.querySelectorAll<HTMLElement>("[data-map-id]")) item.toggleAttribute("data-map-focused", item === card) } }, { signal })
            const head = el("div", "desk_map_node_head"); card.append(head)
            const icon = el("span", "desk_map_icon"); icon.setAttribute("aria-hidden", "true"); icon.textContent = node.icon || state.data?.icons?.[node.kind === "folder" || node.kind === "desktop" ? "folder" : kind === "computes" ? "compute" : "file"] || ""
            if (node.icon && map_image_icon(node.icon)) { const image = el("img", "desk_map_icon"); image.src = node.icon; image.alt = ""; head.append(image) } else head.append(icon)
            const label = el(node.link ? "a" : "span", "desk_map_node_name", node.name); if (label instanceof HTMLAnchorElement) label.href = node.kind === "desktop" ? "#map-desktop" : safe_link(node.link!); label.title = node.name; head.append(label)
            if (node.info && !["files", "people", "chats", "sessions"].includes(kind)) head.append(el("p", "desk_map_node_info", node.info))
            if (kind === "files") {
                const preview = el("button", "desk_map_preview_toggle"); preview.type = "button"; preview.ariaLabel = text("map_preview"); preview.setAttribute("aria-pressed", String(document_state.positions[node.id]?.preview === true)); preview.append(svg("svg", { viewBox: "0 0 24 24", width: "15", height: "15", "aria-hidden": "true" })); preview.firstElementChild!.append(svg("path", { d: paths.eye, fill: "none", stroke: "currentColor", "stroke-width": "1.6" })); head.append(preview)
                preview.disabled = readonly || !editing
                preview.addEventListener("click", () => { if (!editing || readonly) return; const at = document_state.positions[node.id] || { x: node.x, y: node.y }; at.preview = !at.preview; if (at.preview) at.height = Math.max(at.height || node.height, cell * 3); document_state.positions[node.id] = at; force(); save_now() }, { signal })
                if (document_state.positions[node.id]?.preview) { card.classList.add("desk_map_has_preview"); if (node.kind === "folder") folder_preview(card, node); else file_preview(card, node) }
            }
            if (kind === "computes") configure(card, node)
            if (editing && !readonly && ["computes", "windows", "overview"].includes(kind) && node.kind !== "desktop") {
                for (const direction of ["in", "out"]) { const port = el("button", `desk_map_port desk_map_port_${direction}`); port.type = "button"; port.dataset.mapPort = direction; port.ariaLabel = `${node.name} ${direction === "in" ? text("map_input") : text("map_output")}`; card.append(port) }
            }
            if (editing && !readonly && kind !== "computes") head.append(resizer())
            canvas.append(card); if (node.id === focused) card.focus({ preventScroll: true })
        }
        paint_corners(canvas)
        paint_selection()
        if (editing && root_fit_pending) { root_fit_pending = false; fit_root() }
        if (editing && fit_pending) { fit_pending = false; fit_nodes() }
        transform(); focus_controls()
    }
    function resizer(): HTMLElement { const handle = el("button", "desk_map_resize"); handle.type = "button"; handle.ariaLabel = text("map_resize"); handle.append(svg("svg", { viewBox: "0 0 24 24", width: "16", height: "16", "aria-hidden": "true" })); handle.firstElementChild!.append(svg("path", { d: paths.resize, stroke: "currentColor", fill: "none" })); return handle }
    type Subview = { offset: Point, restore(): void, update: (offset: Point) => void, persist: () => void }
    const subviews = new WeakMap<HTMLElement, Subview>()
    function folder_preview(card: HTMLElement, node: Sized, depth = 0, owner = document_state, persist = save_now): void {
        if (depth >= 3) return
        const path = node.id.slice(5), revision = serial
        let pending = directory_previews.get(path)
        if (!pending) { pending = read_directory_preview(path, directory_key(path)); directory_previews.set(path, pending) }
        void pending.then(value => {
            if (signal.aborted || revision !== serial || !card.isConnected) return
            const at = owner.positions[node.id] || { x: node.x, y: node.y, width: node.width, height: node.height }, offset = at.viewport || { x: 0, y: 0 }
            const content = directory_preview(value, map?.dataset.mapLayout || "graph", offset); card.prepend(content)
            const initial_viewport = at.viewport && { ...at.viewport }
            const restore = () => { if (initial_viewport) at.viewport = { ...initial_viewport }; else delete at.viewport }
            const subview: Subview = { offset, restore, update(next) { if (next.x === offset.x && next.y === offset.y) restore(); else at.viewport = next; owner.positions[node.id] = at; subview.offset = next; (content.firstElementChild as HTMLElement).style.transform = `translate(${next.x}px, ${next.y}px)` }, persist }
            subviews.set(content, subview)
            for (const child of value.graph.nodes) {
                const at = value.document.positions[child.id], tile = [...content.querySelectorAll<HTMLElement>("[data-map-open-path]")].find(tile => tile.dataset.mapOpenPath === child.id.slice(5))
                if (!tile || !at?.preview) continue
                tile.classList.add("desk_map_has_preview")
                if (child.kind === "folder") folder_preview(tile, { ...child, x: at.x, y: at.y, width: at.width || 160, height: at.height || 40 }, depth + 1, value.document, () => {
                    if (!readonly && !value.storage.readonly) { const snapshot = structuredClone(value.document); saving = saving.catch(() => {}).then(() => value.storage.write(snapshot)).catch(report) }
                })
                else file_preview(tile, child)
            }
        }).catch(() => {})
    }
    function file_preview(card: HTMLElement, node: Map_Node): void {
        const value = previews.get(node.id)
        if (value) {
            const preview = el(value.mime.startsWith("image/") ? "img" : value.mime.startsWith("video/") ? "video" : value.mime.startsWith("audio/") ? "audio" : "pre", "desk_map_preview")
            if (preview instanceof HTMLMediaElement) { preview.controls = true; preview.autoplay = false; if (preview instanceof HTMLVideoElement) preview.playsInline = true; preview.preload = "metadata"; preview.addEventListener("click", event => event.stopPropagation(), { signal }) }
            if (preview instanceof HTMLImageElement || preview instanceof HTMLMediaElement) preview.src = value.url
            else preview.textContent = value.text || ""
            preview.addEventListener("pointerdown", event => event.stopPropagation(), { signal }); card.prepend(preview); return
        }
        if (pending_previews.has(node.id)) return
        pending_previews.add(node.id); const revision = serial
        void preview_file(node.id.slice(5)).then(async blob => { if (!blob || signal.aborted || revision !== serial) return; const content = { url: URL.createObjectURL(blob), mime: blob.type, text: /^(text\/|application\/)/.test(blob.type) ? (await blob.slice(0, 32000).text()) : undefined }; if (signal.aborted || revision !== serial) { URL.revokeObjectURL(content.url); return }; previews.set(node.id, content); force() }).catch(() => {})
    }
    function configure(card: HTMLElement, node: Map_Node): void {
        const button = el("button", "desk_map_configure"); button.type = "button"; button.textContent = text("map_configure"); button.setAttribute("aria-expanded", String(config === node.id)); card.querySelector(".desk_map_node_head")!.append(button)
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
        const card = el("div", `desk_map_decoration desk_map_decoration_${item.kind}`); if (item.kind !== "elbow") card.tabIndex = 0; card.dataset.mapDecoration = item.id; card.toggleAttribute("data-selected", selected === item.id)
        card.addEventListener("focusin", () => { if (!editing || readonly) return; if (selected !== item.id) text_range = null; selected = item.id; focused_node = ""; focus_controls(); for (const other of canvas.querySelectorAll<HTMLElement>("[data-map-decoration]")) other.toggleAttribute("data-selected", other.dataset.mapDecoration === selected) }, { signal })
        Object.assign(card.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.width}px`, height: `${item.height}px`, "--decoration-color": decoration_color(item), "--decoration-border": item.border === "none" ? "transparent" : !item.border || item.border === "primary" ? "var(--map-primary)" : item.border })
        card.style.setProperty("--decoration-color", decoration_color(item)); card.style.setProperty("--decoration-border", item.border === "none" ? "transparent" : !item.border || item.border === "primary" ? "var(--map-primary)" : item.border)
        if (item.kind !== "rectangle" && !item.border) card.style.setProperty("--decoration-border", "transparent")
        card.style.backgroundColor = decoration_background(item)
        if (item.kind === "elbow") card.append(elbow_drawing(item, readonly || !editing ? undefined : { segment: text("map_move_connector"), start: text("map_move_connector_start"), end: text("map_move_connector_end") }))
        if (item.kind === "rectangle" && item.text) card.append(el("span", "desk_map_group_title", item.text))
        if (item.kind === "image" && item.image) { const image = el("img"); image.src = item.image; image.alt = item.text; image.draggable = false; card.append(image) }
        if (item.kind === "text") {
            text_alignment(card, item.align); const input = el("div", "desk_map_text"); input.dataset.mapTextId = item.id; input.contentEditable = String(editing && !readonly); input.setAttribute("role", "textbox"); input.setAttribute("aria-multiline", "true"); input.setAttribute("aria-readonly", String(readonly || !editing)); input.ariaLabel = text("map_annotation"); paint_text(input, item)
            input.addEventListener("focus", () => { if (editing) { selected = item.id; focused_node = ""; focus_controls() } }, { signal })
            input.addEventListener("input", () => { if (editing && !readonly) update_text(item, input) }, { signal })
            input.addEventListener("paste", event => { event.preventDefault(); if (editing && !readonly) document.execCommand("insertText", false, (event.clipboardData?.getData("text/plain") || "").slice(0, 4000)) }, { signal })
            input.addEventListener("drop", event => event.preventDefault(), { signal })
            input.addEventListener("keydown", event => { if (editing && !readonly && (event.ctrlKey || event.metaKey) && ["b", "i", "u"].includes(event.key.toLowerCase())) { event.preventDefault(); event.stopPropagation(); format_text(({b:"bold",i:"italic",u:"underline"} as Record<string,string>)[event.key.toLowerCase()], false) } }, { signal })
            card.append(input)
        }
        if (editing && !readonly && item.kind === "rectangle") for (const edge of ["n", "ne", "e", "se", "s", "sw", "w", "nw"]) {
            const handle = el("button", `desk_map_rectangle_edge desk_map_rectangle_edge_${edge}`); handle.type = "button"; handle.dataset.mapResize = edge; handle.ariaLabel = `${text("map_resize")} (${edge})`; card.append(handle)
        }
        else if (editing && !readonly && item.kind !== "elbow") card.append(resizer())
        canvas.append(card)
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
            const id = `${edge.from}\u2192${edge.to}`, points = connector({ x: from.x + from.width, y: from.y + snap_connector(from.height / 2) }, { x: to.x, y: to.y + snap_connector(to.height / 2) }, document_state.routes[id]); routes.set(id, points)
            edges.append(svg("path", { d: path_data(points), "marker-end": "url(#desk_map_arrow)", "data-map-edge": id }))
            if (edge.text) { const label = svg("text", { x: String(points[0].x + cell), y: String(points[0].y - 6) }); label.textContent = edge.text; edges.append(label) }
            if (editing && !readonly) for (let i = 0; i < points.length - 1; i++) { const a = points[i], b = points[i + 1]; if (a.x === b.x && a.y === b.y) continue; edges.append(svg("path", { d: path_data([a, b]), class: "desk_map_edge_handle", "data-map-route": id, "data-map-segment": String(i), tabindex: "0", role: "slider", "aria-label": text("map_move_connector"), "aria-valuenow": "0" })) }
        }
        if (preview) { const from = by_id.get(preview.from); if (from) edges.append(svg("path", { d: path_data(connector({ x: from.x + from.width, y: from.y + snap_connector(from.height / 2) }, preview.point)), class: "desk_map_pending_edge" })) }
        canvas.prepend(edges)
    }
    function selection_items(): Selection_Item[] {
        return [...nodes.map(node => ({ key: `node:${node.id}`, id: node.id, kind: "node" as const, x: node.x, y: node.y, width: node.width, height: node.height })), ...document_state.decorations.map(item => ({ key: `decoration:${item.id}`, id: item.id, kind: "decoration" as const, x: item.x, y: item.y, width: item.width!, height: item.height!, ...(item.kind === "elbow" ? { path: elbow_path(item).map(p => ({ x: item.x + p.x, y: item.y + p.y })) } : {}) }))]
    }
    function paint_selection(): void {
        const valid = new Set(selection_items().map(item => item.key)); for (const key of selection) if (!valid.has(key)) selection.delete(key)
        for (const card of canvas.querySelectorAll<HTMLElement>(":scope > [data-map-id], :scope > [data-map-decoration]")) card.toggleAttribute("data-map-selected", selection.has(card.dataset.mapId !== undefined ? `node:${card.dataset.mapId}` : `decoration:${card.dataset.mapDecoration}`))
        if (status.textContent === selection_status) { selection_status = selection.size ? text("map_selection_count").replace("{count}", String(selection.size)) : ""; status.textContent = selection_status }
    }
    function set_selection(keys: Iterable<string>): void {
        selection.clear(); for (const key of keys) selection.add(key)
        const only = selection.size === 1 ? [...selection][0] : ""; selected = only.startsWith("decoration:") ? only.slice(11) : ""; focused_node = only.startsWith("node:") ? only.slice(5) : ""
        selection_status = selection.size ? text("map_selection_count").replace("{count}", String(selection.size)) : ""; status.textContent = selection_status; recovery_controls(); paint_selection()
    }
    function clear_selection(): void { if (selection.size) set_selection([]) }
    type Group = { items: Selection_Item[], routes: Record<string, Point[]>, scale: number }
    function group_snapshot(): Group {
        const items = selection_items().filter(item => selection.has(item.key)), selected_nodes = new Set(items.filter(item => item.kind === "node").map(item => item.id)), paths: Record<string, Point[]> = Object.create(null)
        for (const edge of current_graph.edges) if (selected_nodes.has(edge.from) && selected_nodes.has(edge.to)) { const id = `${edge.from}\u2192${edge.to}`; if (document_state.routes[id]) paths[id] = document_state.routes[id].map(p => ({ ...p })) }
        return { items, routes: paths, scale: view.scale }
    }
    function move_group(group: Group, delta: Point): void {
        const movement = selection_delta(delta, group.items)
        for (const item of group.items) {
            const at = { x: item.x + movement.x, y: item.y + movement.y }
            if (item.kind === "node") document_state.positions[item.id] = { ...document_state.positions[item.id], ...at }
            else { const decoration = document_state.decorations.find(value => value.id === item.id); if (decoration) Object.assign(decoration, at) }
        }
        for (const [id, points] of Object.entries(group.routes)) document_state.routes[id] = points.map(p => ({ x: p.x + movement.x, y: p.y + movement.y }))
    }
    function draw_marquee(point: Point): void {
        if (!drag?.marquee) return
        const box = marquee_bounds(drag.world, point)
        let outline = canvas.querySelector<HTMLElement>(".desk_map_marquee"); if (!outline) { outline = el("div", "desk_map_marquee"); outline.setAttribute("aria-hidden", "true"); canvas.append(outline) }
        Object.assign(outline.style, { left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px` })
        set_selection(selection_items().filter(item => intersects_selection(box, item)).map(item => item.key))
    }
    // A cancelled captured gesture may still produce mouseup/click later. Keep it suppressed until fresh input.
    surface.addEventListener("pointerdown", () => { suppress_click = false }, { signal, capture: true })
    surface.addEventListener("keydown", () => { suppress_click = false }, { signal, capture: true })
    type Drag = { pointer: number, start: Point, world: Point, pan: Point, before?: Map_Document, marquee?: { previous: string[] }, group?: Group, node?: string, decoration?: string, resize?: boolean, edge?: string, subview?: Subview & { open?: HTMLElement }, elbow?: { endpoint?: number, segment?: number }, original?: { x: number, y: number, width: number, height: number }, from?: string, route?: string, segment?: number, points?: Point[], moved: boolean, activate?: boolean, draw?: "rectangle" | "elbow" | "text" | "image" }
    let drag: Drag | null = null
    function drawing_bounds(start: Point, end: Point, unit = cell) {
        const width = Math.min(4000, Math.abs(end.x - start.x)), height = Math.min(4000, Math.abs(end.y - start.y)), reverse_x = end.x < start.x, reverse_y = end.y < start.y
        return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y), width: Math.max(unit, width), height: Math.max(unit, height), reverse_x, reverse_y,
            ...(unit === connector_cell ? { points: elbow_points(width || (!height ? unit : 0), height, reverse_x, reverse_y) } : {}) }
    }
    const world = (event: { clientX: number, clientY: number }, fine = false): Point => { const rect = surface.getBoundingClientRect(); const round = fine ? snap_connector : snap; return { x: round((event.clientX - rect.left - view.x) / view.scale), y: round((event.clientY - rect.top - view.y) / view.scale) } }
    const exact_world = (event: { clientX: number, clientY: number }): Point => { const rect = surface.getBoundingClientRect(); return { x: (event.clientX - rect.left - view.x) / view.scale, y: (event.clientY - rect.top - view.y) / view.scale } }
    surface.addEventListener("pointerdown", event => {
        if (!editing || !event.shiftKey || event.button !== 0 || !loaded || drag || (event.target as Element).closest(".desk_map_configuration")) return
        event.preventDefault(); event.stopPropagation(); stop_drawing(); surface.focus({ preventScroll: true })
        drag = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, world: exact_world(event), pan: view, moved: false, marquee: { previous: [...selection] } }
        surface.setPointerCapture(event.pointerId); draw_marquee(drag.world)
    }, { signal, capture: true })
    surface.addEventListener("pointerdown", event => {
        if (!editing || event.button !== 0 || !loaded || event.shiftKey || drag) return
        const target = event.target as Element
        if (!drawing && target.closest("input, textarea, select, audio, video, .desk_map_text, .desk_map_configuration")) return
        clearTimeout(save_timer)
        const before = structuredClone(document_state)
        if (drawing === "image" && !pending_image) { event.preventDefault(); return }
        if (drawing && !readonly && (drawing !== "image" || pending_image)) {
            surface.focus({ preventScroll: true }); event.preventDefault(); drag = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, world: world(event, drawing === "elbow"), pan: { ...view }, before, moved: false, draw: drawing }; surface.setPointerCapture(event.pointerId); return
        }
        const pane = target.closest<HTMLElement>(".desk_map_subdesk"), subview = pane && subviews.get(pane)
        if (subview) {
            event.preventDefault(); drag = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, world: world(event), pan: { ...view }, before, moved: false, subview: { ...subview, offset: { ...subview.offset }, open: (() => { const child = target.closest<HTMLElement>("[data-map-open-path]"); return child && pane!.contains(child) ? child : undefined })() } }; surface.setPointerCapture(event.pointerId); return
        }
        const port = target.closest<HTMLElement>("[data-map-port]"), handle = target.closest<SVGElement>("[data-map-route]"), card = target.closest<HTMLElement>("[data-map-id]"), decoration = target.closest<HTMLElement>("[data-map-decoration]"), resize = !!target.closest(".desk_map_resize, [data-map-resize]")
        if (target.closest("input, textarea, select, audio, video, .desk_map_text, .desk_map_configuration, [data-map-open-path]") || target.closest("button") && !port && !resize || readonly && (card || decoration || handle)) return
        if (port && port.dataset.mapPort !== "out") return
        const key = card ? `node:${card.dataset.mapId}` : decoration ? `decoration:${decoration.dataset.mapDecoration}` : ""
        if (!readonly && selection.size > 1 && selection.has(key) && !port && !resize && !target.closest("[data-map-elbow-endpoint]")) {
            event.preventDefault(); clearTimeout(save_timer); surface.focus({ preventScroll: true }); drag = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, world: world(event), pan: { ...view }, before, moved: false, group: group_snapshot() }; surface.setPointerCapture(event.pointerId); return
        }
        if (selection.size && !selection.has(key)) clear_selection()
        if (card) { focused_node = card.dataset.mapId!; selected = ""; focus_controls() }
        if (decoration) { focused_node = ""; selected = decoration.dataset.mapDecoration!; const item = document_state.decorations.find(item => item.id === selected); if (item) { color.value = color_value(item.color); fill.value = item.fill ? "primary" : "none"; border.value = item.border === "none" ? "none" : !item.border || item.border === "primary" ? "primary" : "custom"; if (border.value === "custom") border_color.value = item.border! } }
        focus_controls()
        const node = nodes.find(node => node.id === card?.dataset.mapId), item = document_state.decorations.find(item => item.id === decoration?.dataset.mapDecoration)
        if (item?.kind === "rectangle" && !resize) { event.preventDefault(); force(); return }
        drag = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY }, world: world(event), edge: target.closest<HTMLElement>("[data-map-resize]")?.dataset.mapResize, pan: { x: view.x, y: view.y }, before, moved: false, node: card?.dataset.mapId, decoration: decoration?.dataset.mapDecoration, resize, original: node || item ? { x: (node || item)!.x, y: (node || item)!.y, width: (node || item)!.width!, height: (node || item)!.height! } : undefined, from: port ? card?.dataset.mapId : undefined, route: handle?.dataset.mapRoute, segment: Number(handle?.dataset.mapSegment), points: handle ? routes.get(handle.dataset.mapRoute!) : undefined }
        const elbow_handle = target.closest<SVGElement>("[data-map-elbow-segment], [data-map-elbow-endpoint]")
        if (item?.kind === "elbow" && elbow_handle) {
            drag.elbow = elbow_handle.hasAttribute("data-map-elbow-endpoint") ? { endpoint: elbow_handle.dataset.mapElbowEndpoint === "start" ? 0 : elbow_path(item).length - 1 } : { segment: Number(elbow_handle.dataset.mapElbowSegment) }
            drag.points = elbow_path(item).map(p => ({ x: p.x + item.x, y: p.y + item.y }))
        }
        drag.activate = !target.closest("[data-map-open-path]") && !!card?.querySelector("a.desk_map_node_name") && !!target.closest(".desk_map_node_name, .desk_map_node_head > .desk_map_icon")
        if (!drag.activate) event.preventDefault()
        surface.setPointerCapture(event.pointerId)
    }, { signal })
    surface.addEventListener("pointermove", event => {
        if (!drag || drag.pointer !== event.pointerId) return
        const dx = event.clientX - drag.start.x, dy = event.clientY - drag.start.y
        if (Math.abs(dx) + Math.abs(dy) < 4 && !drag.moved) return
        drag.moved = true
        const delta = { x: dx / view.scale, y: dy / view.scale }
        if (drag.marquee) draw_marquee(exact_world(event))
        else if (drag.group) { move_group(drag.group, { x: dx / drag.group.scale, y: dy / drag.group.scale }); force() }
        else if (drag.subview) { drag.subview.update({ x: Math.max(-999960, Math.min(999960, snap(drag.subview.offset.x + delta.x))), y: Math.max(-999960, Math.min(999960, snap(drag.subview.offset.y + delta.y))) }) }
        else if (drag.draw) {
            canvas.querySelector(".desk_map_draft")?.remove()
            const point = world(event, drag.draw === "elbow"), draft: Decoration = { id: "draft", kind: drag.draw, ...drawing_bounds(drag.world, point, drag.draw === "elbow" ? connector_cell : cell), text: "", color: drag.draw === "text" || drag.draw === "elbow" ? "primary" : color.value }
            const box = el("div", `desk_map_decoration desk_map_decoration_${drag.draw} desk_map_draft`)
            Object.assign(box.style, { left: `${draft.x}px`, top: `${draft.y}px`, width: `${draft.width}px`, height: `${draft.height}px`, "--decoration-color": decoration_color(draft) })
            if (drag.draw === "elbow") box.append(elbow_drawing(draft))
            if (drag.draw === "image" && pending_image) { const preview = el("img"); preview.src = pending_image; box.append(preview) }
            if (drag.draw === "text") box.textContent = text("map_new_text")
            canvas.append(box)
        }
        else if (drag.from) draw_edges({ from: drag.from, point: world(event, true) })
        else if (drag.route && drag.points) { document_state.routes[drag.route] = move_segment(drag.points, drag.segment!, delta); draw_edges() }
        else if (drag.elbow && drag.points) {
            const item = document_state.decorations.find(item => item.id === drag!.decoration)
            if (item) { edit_elbow(item, drag.points, drag.elbow, delta); force() }
        }
        else if (drag.original) {
            const fine = document_state.decorations.find(item => item.id === drag!.decoration)?.kind === "elbow", round = fine ? snap_connector : snap, unit = fine ? connector_cell : cell
            const original = drag.original, placement = drag.edge ? resize_rectangle(original, drag.edge, delta) : drag.resize ? { x: original.x, y: original.y, width: Math.min(4000, Math.max(unit, round(original.width + delta.x))), height: Math.min(4000, Math.max(unit, round(original.height + delta.y))) } : { ...original, x: round(original.x + delta.x), y: round(original.y + delta.y) }
            if (drag.node) document_state.positions[drag.node] = { ...document_state.positions[drag.node], ...placement }
            else { const item = document_state.decorations.find(item => item.id === drag!.decoration); if (item) Object.assign(item, placement) }
            force()
        } else { view.x = drag.pan.x + dx; view.y = drag.pan.y + dy; transform() }
    }, { signal })
    function cycle_endpoint(item: Decoration, endpoint: "start" | "end"): void {
        if (endpoint === "start") item.start_style = next_endpoint_style(item.start_style || "none")
        else item.end_style = next_endpoint_style(item.end_style || "arrow")
        selected = item.id; save_now(); force()
    }
    function edit_elbow(item: Decoration, points: Point[], handle: { endpoint?: number, segment?: number }, delta: Point): void {
        const edited = handle.endpoint !== undefined ? move_endpoint(points, handle.endpoint, delta) : orthogonal([points[0], ...move_segment(points, handle.segment!, delta), points.at(-1)!])
        const bounds = elbow_bounds(edited)
        if (edited.length <= 128 && bounds.width <= 4000 && bounds.height <= 4000 && Math.abs(bounds.x) < 1e6 && Math.abs(bounds.y) < 1e6) Object.assign(item, bounds)
    }
    function end_drag(event: PointerEvent, cancelled = false): void {
        if (!drag || drag.pointer !== event.pointerId) return
        const finished = drag; drag = null; suppress_click = finished.moved || cancelled
        if (surface.hasPointerCapture(event.pointerId)) surface.releasePointerCapture(event.pointerId)
        if (finished.marquee) { canvas.querySelector(".desk_map_marquee")?.remove(); suppress_click = true; if (cancelled) set_selection(finished.marquee.previous); force(); return }
        if (cancelled) {
            if (finished.before) document_state = finished.before
            if (!finished.before && finished.group) move_group(finished.group, { x: 0, y: 0 })
            if (finished.subview) { finished.subview.update(finished.subview.offset); finished.subview.restore() }
            view = { ...view, ...finished.pan }; transform(); canvas.querySelector(".desk_map_draft")?.remove(); if (finished.draw) stop_drawing(); force(); return
        }
        if (finished.group) { save_now(); suppress_click = true; force(); return }
        if (finished.draw) {
            canvas.querySelector(".desk_map_draft")?.remove(); suppress_click = true
            if (!cancelled) add_decoration(finished.draw, finished.draw === "image" ? pending_image : undefined, finished.moved ? drawing_bounds(finished.world, world(event, finished.draw === "elbow"), finished.draw === "elbow" ? connector_cell : cell) : { ...finished.world, width: finished.draw === "text" ? 160 : 240, height: finished.draw === "text" ? 80 : 160 })
            return
        }
        if (finished.subview) { if (finished.moved) finished.subview.persist(); else if (!cancelled) finished.subview.open?.click(); return }
        if (!cancelled && !finished.moved && finished.elbow?.endpoint !== undefined) {
            const item = document_state.decorations.find(item => item.id === finished.decoration)
            if (item) cycle_endpoint(item, finished.elbow.endpoint === 0 ? "start" : "end")
            suppress_click = true; return
        }
        if (!cancelled && !finished.moved && finished.activate) { [...canvas.querySelectorAll<HTMLElement>("[data-map-id]")].find(card => card.dataset.mapId === finished.node)?.querySelector<HTMLAnchorElement>("a")?.click() }
        if (!cancelled && finished.from) {
            const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-map-port="in"]'), to = target?.closest<HTMLElement>("[data-map-id]")?.dataset.mapId
            if (to && to !== finished.from) { try { if (kind === "computes") page!.dispatchEvent(new CustomEvent("jazu:map-connect", { detail: { from: finished.from, to } })); else if (kind === "windows") connect_flow(finished.from, to, flow.value); else { const edges = document_state.routes; edges[`link:${finished.from}\u2192${to}`] = []; } } catch (error) { report(error) } }
        }
        if (!finished.node && !finished.decoration && !finished.route && !finished.from && finished.moved) camera_dirty = true
        save_now(); force()
    }
    surface.addEventListener("pointerup", event => end_drag(event), { signal }); surface.addEventListener("pointercancel", event => end_drag(event, true), { signal }); surface.addEventListener("lostpointercapture", event => { if (drag) end_drag(event, true) }, { signal })
    surface.addEventListener("click", event => {
        if (suppress_click) { event.preventDefault(); event.stopPropagation(); return }
        if ((event.target as Element).closest(".desk_map_text")) return
        const nested = (event.target as Element).closest<HTMLElement>("[data-map-open-path]")
        if (nested && kind === "files") { event.preventDefault(); event.stopPropagation(); if (nested.dataset.mapOpenKind === "folder") void navigate(nested.dataset.mapOpenPath!, nested); else { mode(false); const item = state.focused || new_window(); if (item) void open_source(item, `file://${nested.dataset.mapOpenPath}`) }; return }
        const target = event.target as Element, icon = target.closest(".desk_map_node_head > .desk_map_icon")
        const link = target.closest<HTMLAnchorElement>("a") || icon?.parentElement?.querySelector<HTMLAnchorElement>("a.desk_map_node_name"), id = link?.closest<HTMLElement>("[data-map-id]")?.dataset.mapId, node = nodes.find(node => node.id === id)
        if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
        if (kind === "files" && node?.kind === "folder") { event.preventDefault(); void navigate(node.id.slice(5)); return }
        if (node?.kind === "desktop") { event.preventDefault(); event.stopPropagation(); page!.dispatchEvent(new CustomEvent("jazu:map-open-desktop", { detail: node.id.slice(8) })); return }
        const uri = link.getAttribute("href") || "", match = /^window:(\d+)$/.exec(uri)
        if (match) { event.preventDefault(); const item = state.windows.find(item => item.id === Number(match[1])); if (item) { mode(false); focus_window(item); item.el.focus({ preventScroll: true }) } }
        else if (/^(?:file:\/\/|pid:|im:)/.test(uri)) { event.preventDefault(); mode(false); const existing = state.windows.find(item => `pid:${item.pid}` === uri); if (existing) { focus_window(existing); return }; const item = state.focused || new_window(); if (item) { focus_window(item); void open_source(item, uri) } }
    }, { signal })
    surface.addEventListener("dragstart", event => event.preventDefault(), { signal })
    viewport.addEventListener("keydown", event => {
        if (event.key === "Delete" && editing && !readonly && !(event.target as Element).closest("input, textarea, select, [contenteditable=true]") && focused_decoration()) { event.preventDefault(); delete_decoration(); return }
        if (editing && (event.ctrlKey || event.metaKey) && ["b", "i", "u"].includes(event.key.toLowerCase()) && focused_decoration()?.kind === "text") { event.preventDefault(); format_text(({b:"bold",i:"italic",u:"underline"} as Record<string,string>)[event.key.toLowerCase()], true); return }
        if ((event.ctrlKey || event.metaKey) && ["1", "2", "3", "4"].includes(event.key) && !readonly && loaded) {
            event.preventDefault(); if (!editing) set_editing(true); drawing_tools.get(["rectangle", "elbow", "text", "image"][Number(event.key) - 1])?.click(); return
        }
        if (event.key !== "Escape") return
        if (drag) { event.preventDefault(); end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true); return }
        if (drawing) stop_drawing()
        if (selection.size) { event.preventDefault(); clear_selection(); force() }
    }, { signal })
    surface.addEventListener("dblclick", event => { if ((event.target as Element).closest("a, button, input, textarea, .desk_map_text")) return; (event.target as Element).closest<HTMLElement>("[data-map-id]")?.querySelector<HTMLAnchorElement>("a")?.click() }, { signal })
    surface.addEventListener("wheel", event => { if (!editing) return; if (drag) { event.preventDefault(); return }; const target = event.target as Element, info = target.closest<HTMLElement>(".desk_map_node_info"); if (target.closest("input, textarea, .desk_map_text, .desk_map_configuration") || info && info.scrollHeight > info.clientHeight) return; event.preventDefault(); const rect = surface.getBoundingClientRect(); zoom(Math.exp(-Math.max(-100, Math.min(100, event.deltaY)) * .002), event.clientX - rect.left, event.clientY - rect.top) }, { signal, passive: false })
    surface.addEventListener("keydown", event => {
        if (!editing || (event.target as Element).closest("input, textarea, select, .desk_map_text")) return
        const rectangle_edge = (event.target as Element).closest<HTMLElement>("[data-map-resize]")
        if (rectangle_edge && !readonly && event.key.startsWith("Arrow")) {
            event.preventDefault(); const id = rectangle_edge.closest<HTMLElement>("[data-map-decoration]")?.dataset.mapDecoration, item = document_state.decorations.find(item => item.id === id), edge = rectangle_edge.dataset.mapResize!
            if (item?.kind === "rectangle") {
                selected = item.id; Object.assign(item, resize_rectangle({ x: item.x, y: item.y, width: item.width!, height: item.height! }, edge, { x: event.key === "ArrowLeft" ? -cell : event.key === "ArrowRight" ? cell : 0, y: event.key === "ArrowUp" ? -cell : event.key === "ArrowDown" ? cell : 0 }))
                force(); save_now(); [...canvas.querySelectorAll<HTMLElement>("[data-map-decoration]")].find(card => card.dataset.mapDecoration === id)?.querySelector<HTMLButtonElement>(`[data-map-resize="${edge}"]`)?.focus()
            }; return
        }
        const elbow = (event.target as Element).closest<SVGElement>("[data-map-elbow-segment], [data-map-elbow-endpoint]")
        if (elbow?.dataset.mapElbowEndpoint && !readonly && ["Enter", " "].includes(event.key)) {
            event.preventDefault(); const item = document_state.decorations.find(item => item.id === elbow.closest<HTMLElement>("[data-map-decoration]")?.dataset.mapDecoration)
            if (item) { const endpoint = elbow.dataset.mapElbowEndpoint as "start" | "end"; cycle_endpoint(item, endpoint); [...canvas.querySelectorAll<HTMLElement>("[data-map-decoration]")].find(card => card.dataset.mapDecoration === item.id)?.querySelector<SVGElement>(`[data-map-elbow-endpoint="${endpoint}"]`)?.focus() }; return
        }
        if (elbow && !readonly && event.key.startsWith("Arrow")) {
            event.preventDefault()
            const id = elbow.closest<HTMLElement>("[data-map-decoration]")?.dataset.mapDecoration, item = document_state.decorations.find(item => item.id === id)
            if (item) {
                selected = item.id
                const endpoint = elbow.dataset.mapElbowEndpoint, segment = elbow.dataset.mapElbowSegment, points = elbow_path(item)
                edit_elbow(item, points.map(p => ({ x: p.x + item.x, y: p.y + item.y })), endpoint ? { endpoint: endpoint === "start" ? 0 : points.length - 1 } : { segment: Number(segment) }, { x: event.key === "ArrowLeft" ? -connector_cell : event.key === "ArrowRight" ? connector_cell : 0, y: event.key === "ArrowUp" ? -connector_cell : event.key === "ArrowDown" ? connector_cell : 0 })
                force(); save_now()
                const card = [...canvas.querySelectorAll<HTMLElement>("[data-map-decoration]")].find(card => card.dataset.mapDecoration === id)
                card?.querySelector<SVGElement>(endpoint ? `[data-map-elbow-endpoint="${endpoint}"]` : `[data-map-elbow-segment="${segment}"]`)?.focus()
            }
            return
        }
        const edge = (event.target as Element).closest<SVGElement>("[data-map-route]")
        if (edge && !readonly && event.key.startsWith("Arrow")) { event.preventDefault(); const id = edge.dataset.mapRoute!, points = routes.get(id); if (points) { document_state.routes[id] = move_segment(points, Number(edge.dataset.mapSegment), { x: event.key === "ArrowLeft" ? -connector_cell : event.key === "ArrowRight" ? connector_cell : 0, y: event.key === "ArrowUp" ? -connector_cell : event.key === "ArrowDown" ? connector_cell : 0 }); draw_edges(); canvas.querySelector<SVGElement>("[data-map-route]")?.focus(); save_now() }; return }
        if (event.key === "Escape" && drawing) { stop_drawing(); return }
        if (event.key === "Delete" && selected && !readonly) { event.preventDefault(); delete_decoration(); return }
        if (!readonly && selection.size > 1 && event.shiftKey && event.key.startsWith("Arrow")) {
            event.preventDefault(); const group = group_snapshot(), step = group.items.every(item => item.path) ? connector_cell : cell
            move_group(group, { x: event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0, y: event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0 }); force(); save_now(); return
        }
        const card = (event.target as Element).closest<HTMLElement>("[data-map-id]"), node = nodes.find(node => node.id === card?.dataset.mapId)
        if (node && event.shiftKey && event.key.startsWith("Arrow")) { event.preventDefault(); if (readonly) return; const dx = event.key === "ArrowLeft" ? -cell : event.key === "ArrowRight" ? cell : 0, dy = event.key === "ArrowUp" ? -cell : event.key === "ArrowDown" ? cell : 0; document_state.positions[node.id] = { ...document_state.positions[node.id], x: snap(node.x + dx), y: snap(node.y + dy) }; force(); save_now() }
        else if (event.key === "Enter" && node && event.target === card) { event.preventDefault(); card?.querySelector<HTMLAnchorElement>("a")?.click() }
        else if (["+", "=", "-", "0"].includes(event.key)) { event.preventDefault(); event.key === "0" ? center() : zoom(event.key === "-" ? 1 / 1.2 : 1.2) }
        else if (event.target === surface && event.key.startsWith("Arrow")) { event.preventDefault(); camera_dirty = true; view.x += event.key === "ArrowLeft" ? cell : event.key === "ArrowRight" ? -cell : 0; view.y += event.key === "ArrowUp" ? cell : event.key === "ArrowDown" ? -cell : 0; transform(); save_later() }
    }, { signal })
    function mode(on: boolean): void { if (!on && drag) end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true); const was_hidden = viewport.hidden, visible = on && !!map && kind !== "options"; desk.dataset.displayMode = visible ? "map" : "window"; viewport.hidden = !visible; toggle!.setAttribute("aria-pressed", String(visible)); toggle!.title = toggle!.ariaLabel = text(visible ? "desk_windows" : "desk_map"); arrange(); if (visible && was_hidden && kind === "files") { save_now(); void context() }; render() }
    function sync(): void {
        const tabs = [...side.querySelectorAll<HTMLDetailsElement>(".desk_side_tabs_drop")], index = tabs.findIndex(tab => tab.open), pages = [...side.querySelectorAll<HTMLElement>(":scope > .desk_side_page")]
        pages.forEach((item, i) => { item.hidden = i !== index; item.style.display = i === index ? "block" : "none" })
        const next_page = pages[index] || null, next_map = next_page?.querySelector<HTMLElement>(".desk_map") || null
        if (next_map !== map || next_page !== page) {
            if (drag) end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true)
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
    document.addEventListener("jazu:fs:changed", event => { if ((event as CustomEvent<{ compute?: boolean }>).detail?.compute && drag) end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true); if ((kind === "files" && !viewport.hidden || map?.dataset.mapStorage && (event as CustomEvent<{ compute?: boolean }>).detail?.compute) && !drag) { save_now(); if ((event as CustomEvent<{ compute?: boolean }>).detail?.compute) file_path = ""; void context() } }, { signal })
    document.addEventListener("jazu:account-home", () => { if (drag) end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true); save_now(); file_path = ""; void context() }, { signal })
    const observer = new MutationObserver(sync); observer.observe(side, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["open"] })
    const unsubscribe = subscribe_processes(render)
    desk.setAttribute("data-map-ready", ""); sync(); if (desk.hasAttribute("data-map-initial")) mode(true)
    return { mode, refresh: render, dispose() { if (drag) end_drag(new PointerEvent("pointercancel", { pointerId: drag.pointer }), true); save_now(); serial++; clearTimeout(save_timer); abort.abort(); observer.disconnect(); unsubscribe(); disconnect_processes(); for (const preview of previews.values()) URL.revokeObjectURL(preview.url); viewport.remove(); desk.removeAttribute("data-map-ready") } }
}
function safe_link(link: string): string { try { return ["http:", "https:", "file:", "window:", "pid:", "im:", "desktop:"].includes(new URL(link, location.href).protocol) || link.startsWith("#") ? link : "#" } catch { return "#" } }
