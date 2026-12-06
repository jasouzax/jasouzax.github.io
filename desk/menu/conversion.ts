import { append_settings, settings_item } from "./fields.ts"
/** Conversion controls follow the selected child; settings persist with desktop groups. */
import { latest_bytes } from "../plugin/flow.ts"
import { load_pdf_tools } from "../conversion/pdf.ts"
import { state, new_window, focus_window, type desk_window } from "../index.ts"
import { set_mime } from "../action/resource.ts"
import { converters, available_converters } from "../conversion/index.ts"
import { route } from "../conversion/graph.ts"
export function init_conversion_menu(desk: HTMLElement): () => void {
    const side = desk.querySelector(".desk_side"), tabs = side?.querySelector(".desk_side_tabs_ul")
    if (!side || !tabs) return () => {}
    const abort = new AbortController(), tab = document.createElement("li"), toggle = document.createElement("details")
    toggle.className = "desk_side_tabs_drop"; toggle.name = "desk_side_tab"; toggle.dataset.path = "desk:conversion"
    const summary = document.createElement("summary"), icon = document.createElement("span")
    icon.className = "desk_menu_tab_icon"; icon.setAttribute("aria-hidden", "true"); icon.textContent = state.data?.icons?.menu || state.data?.icons?.window || ""
    summary.append(icon, "Options")
    toggle.append(summary); tab.append(toggle); tabs.append(tab)
    const panel = document.createElement("div")
    panel.className = "desk_side_page desk_conversion_menu"; panel.dataset.path = "desk:conversion"; panel.hidden = true
    side.append(panel)
    const options = document.createElement("div"); options.className = "desk_settings"; panel.append(options)
    let selected: desk_window | null = null, key = "", graph_key = "", graph = converters
    const draw = () => {
        const item = state.focused, child = item?.parent && !item.picks.own ? item : null
        const source = child?.parent || item
        tab.hidden = !item
        const next = JSON.stringify([item?.id, source?.mime, source?.path, source?.mode, child?.mime, item?.conversion])
        if (next === key && selected === item) return
        key = next; selected = item; options.replaceChildren()
        if (!item || !source) return
        const source_key = JSON.stringify([source.mime, source.path, source.mode])
        if (source_key !== graph_key) {
            graph_key = source_key; graph = converters
            void available_converters({ mime: source.mime, path: source.path, mode: source.mode }).then(edges => {
                if (abort.signal.aborted || graph_key !== source_key) return
                graph = edges; key = ""; draw()
            })
        }
        const heading = document.createElement("h3"); heading.textContent = child ? `window:${source.id} → window:${child.id}` : `window:${item.id} · ${item.mime || "Drop or upload a file"}`
        const form = document.createElement("form"), label = document.createElement("label"), select = document.createElement("select")
        label.textContent = "Output MIME "; select.name = "mime"; select.setAttribute("aria-label", "Output MIME")
        const targets = [...new Set(graph.map(edge => edge.to))].filter(mime => route(graph, source.mime, mime))
        const output_mime = child?.mime || item.mime
        if (output_mime && !targets.includes(output_mime)) targets.unshift(output_mime)
        const blank = document.createElement("option"); blank.value = ""; blank.textContent = "Choose a format"; select.append(blank)
        for (const mime of targets) { const option = document.createElement("option"); option.value = option.textContent = mime; select.append(option) }
        select.value = output_mime; label.append(select); form.append(label)
        const path = route(graph, source.mime, output_mime), info = document.createElement("p")
        info.dataset.conversionRoute = ""
        info.textContent = !output_mime ? "Choose an output format." : path ? [source.mime, ...path.map(edge => edge.to)].join(" → ") : "No conversion route available."
        const fields = new Map(path?.flatMap(edge => edge.fields ?? []).map(field => [field.key, field]) ?? [])
        const output = settings_item("Output", "file_new", true)
        output.body.append(label, info); form.append(output.article)
        append_settings(form, [...fields.values()], item.conversion)
        const apply = document.createElement("button"); apply.type = "submit"; apply.textContent = "Apply conversion"; apply.disabled = !output_mime || !path
        select.addEventListener("change", () => {
            const target = child || new_window(undefined, item)
            if (!target) return
            target.mode = "view"; target.picks.own = false
            set_mime(target, select.value); focus_window(target)
        })
        form.addEventListener("submit", event => {
            event.preventDefault()
            const target = child || new_window(undefined, item)
            if (!target) return
            target.conversion = { ...Object.fromEntries([...new FormData(form)].filter(([key]) => key !== "mime").map(([key, value]) => [key, String(value)])), _run: crypto.randomUUID() }
            target.mode ||= "view"; target.picks.own = false; target.picks.mime = true
            set_mime(target, select.value); focus_window(target)
        })
        apply.className = "desk_settings_apply"; form.append(apply); options.append(form)
        if (child && source.mime === "application/pdf" && !desk.hasAttribute("data-fixed")) {
            const split = document.createElement("button"), status = document.createElement("p")
            split.type = "button"; split.textContent = "Split into individual pages"; status.setAttribute("role", "status")
            split.addEventListener("click", async () => {
                const parent = child.parent!, source = parent.file, bytes = latest_bytes(parent)
                if (!source) { status.textContent = "Waiting for parent PDF."; return }
                split.disabled = true
                try {
                    const { PDFDocument } = await load_pdf_tools()
                    const pdf = await PDFDocument.load(bytes ? new Uint8Array(bytes) : await source.arrayBuffer())
                    const count = pdf.getPageCount()
                    if (!count || count > 32 || state.windows.length + count - 1 > 64) throw new Error("Split supports up to 32 pages and 64 total windows; extract a smaller range first.")
                    if (abort.signal.aborted || !state.windows.includes(child) || child.parent !== parent || parent.file !== source || latest_bytes(parent) !== bytes) return
                    for (let index = 0; index < count; index++) {
                        const target = index === 0 ? child : new_window(undefined, parent)
                        if (!target) break
                        target.conversion = { ...child.conversion, pdf_pages: String(index + 1) }
                        target.picks.own = false; set_mime(target, "application/pdf")
                    }
                    focus_window(child)
                } catch (error) { status.textContent = String(error) }
                finally { split.disabled = false }
            })
            options.append(split, status)
        }
    }
    const queue = () => queueMicrotask(() => { if (!abort.signal.aborted) draw() })
    document.addEventListener("jazu:desk:change", queue, { signal: abort.signal })
    draw()
    return () => { abort.abort(); panel.remove(); tab.remove() }
}
