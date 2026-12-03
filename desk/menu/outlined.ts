/* Accessible outlined fields; labels and suffix actions remain separate interactive elements. */
let next_field = 0
export function outlined_field(caption: string, control: HTMLInputElement | HTMLSelectElement): HTMLElement {
    const field = document.createElement("div"), label = document.createElement("label"), row = document.createElement("div")
    field.className = "desk_outlined_field"; row.className = "desk_outlined_control"
    control.id ||= `desk-field-${++next_field}`; label.htmlFor = control.id; label.textContent = caption
    row.append(control); field.append(label, row)
    return field
}
