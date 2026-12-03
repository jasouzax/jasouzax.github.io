/** Small native-modal primitives: labelled fields, inline validation and explicit cancellation. */
export function dialog_close_button(label: string, run: () => void): HTMLButtonElement {
    const button = document.createElement("button"); button.type = "button"; button.className = "desk_dialog_close"; button.title = button.ariaLabel = label
    const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(icon.namespaceURI, "path")
    icon.setAttribute("viewBox", "0 0 24 24"); icon.setAttribute("width", "20"); icon.setAttribute("height", "20"); icon.setAttribute("aria-hidden", "true")
    path.setAttribute("d", "M6 6l12 12M18 6L6 18"); path.setAttribute("stroke", "currentColor"); path.setAttribute("stroke-width", "2"); path.setAttribute("fill", "none"); icon.append(path); button.append(icon); button.addEventListener("click", run)
    return button
}
let next_dialog = 0
export function ask_value(options: { title: string, label: string, hint: string, confirm: string, cancel: string, close: string, required: string, initial?: string, placeholder?: string, type?: string, validate(value: string): string | null, signal?: AbortSignal }): Promise<string | null> {
    if (options.signal?.aborted || document.querySelector("dialog[data-value-dialog]")) return Promise.resolve(null)
    return new Promise(resolve => {
        const dialog = document.createElement("dialog"), form = document.createElement("form"), header = document.createElement("div"), title = document.createElement("h2"), label = document.createElement("label"), input = document.createElement("input"), hint = document.createElement("p"), status = document.createElement("p"), actions = document.createElement("div"), submit = document.createElement("button"), cancel = document.createElement("button")
        const id = `ui-value-${++next_dialog}`; let ended = false
        dialog.className = "desk_save_dialog"; dialog.dataset.valueDialog = ""; dialog.setAttribute("aria-labelledby", title.id = `${id}-title`); header.className = "desk_dialog_header"; title.textContent = options.title
        form.noValidate = true; label.textContent = options.label; input.name = "value"; input.type = options.type || "text"; input.required = true; input.value = options.initial || ""; input.placeholder = options.placeholder || ""; input.maxLength = 2048; input.autocomplete = "off"; input.setAttribute("aria-describedby", `${id}-hint ${id}-status`)
        hint.className = "desk_dialog_hint"; hint.id = `${id}-hint`; hint.textContent = options.hint; status.id = `${id}-status`; status.setAttribute("role", "status"); label.append(input)
        const done = (value: string | null) => { if (ended) return; ended = true; document.removeEventListener("jazu:page", dismiss); options.signal?.removeEventListener("abort", dismiss); dialog.close(); dialog.remove(); resolve(value) }
        const dismiss = () => done(null)
        header.append(title, dialog_close_button(options.close, dismiss)); actions.className = "desk_dialog_actions"; cancel.type = "button"; cancel.textContent = options.cancel; submit.type = "submit"; submit.textContent = options.confirm; actions.append(cancel, submit); form.append(header, label, hint, status, actions); dialog.append(form); document.body.append(dialog)
        input.addEventListener("input", () => { input.removeAttribute("aria-invalid"); status.textContent = "" }); cancel.addEventListener("click", dismiss); dialog.addEventListener("cancel", event => { event.preventDefault(); dismiss() }); document.addEventListener("jazu:page", dismiss); options.signal?.addEventListener("abort", dismiss, { once: true })
        form.addEventListener("submit", event => { event.preventDefault(); const value = input.value.trim(), error = value ? options.validate(value) : options.required; if (error) { status.textContent = error; input.setAttribute("aria-invalid", "true"); input.focus(); return }; done(value) })
        dialog.showModal(); input.focus(); input.select()
    })
}
