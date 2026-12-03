/** Media Edit mode retains a real preview and changes the split's conversion settings. */
import { new_window, focus_window, type desk_window } from "../../index.ts"
import { set_mime } from "../../action/resource.ts"
import { converters } from "../../conversion/index.ts"
import { route } from "../../conversion/graph.ts"
export function media_editor(item: desk_window, preview: HTMLElement): HTMLElement {
    const root = document.createElement("div"), form = document.createElement("form")
    root.className = "desk_media_editor"; form.setAttribute("aria-label", "Media editor")
    const path = route(converters, item.parent?.mime || item.mime, item.mime)
    const fields = new Map(path?.flatMap(edge => edge.fields ?? []).map(field => [field.key, field]))
    for (const field of fields.values()) {
        const label = document.createElement("label"), input = document.createElement("input")
        label.textContent = field.label + " "; input.name = field.key; input.type = field.type || "text"
        input.value = item.conversion?.[field.key] ?? field.value
        for (const attr of ["min", "max", "step"] as const) if (field[attr]) input.setAttribute(attr, field[attr]!)
        label.append(input); form.append(label)
    }
    const apply = document.createElement("button"); apply.type = "submit"; apply.textContent = "Apply edits"; apply.disabled = !path?.length
    form.append(apply)
    form.addEventListener("submit", event => {
        event.preventDefault()
        const target = item.parent && !item.picks.own ? item : new_window(undefined, item)
        if (!target) return
        target.mode = "edit"; target.picks.own = false
        target.conversion = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, String(value)]))
        target.conversion._run = crypto.randomUUID()
        set_mime(target, item.mime); focus_window(target)
    })
    root.append(form, preview); return root
}
