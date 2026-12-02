/* One bounded chord maps to named XKB keys; compositor arguments never contain executable text. */
export function wayland_chord(value: string): string[] {
    if (!/^[A-Za-z0-9_+]{1,80}$/.test(value)) throw new Error("Invalid key combination")
    const parts = value.split("+"), key = parts.pop()!
    const aliases: Record<string, string> = { ctrl: "ctrl", control: "ctrl", alt: "alt", shift: "shift", super: "logo", meta: "logo", win: "logo", logo: "logo", altgr: "altgr" }
    const modifiers = parts.map(part => aliases[part.toLowerCase()])
    if (!key || modifiers.length > 5 || modifiers.some(value => !value) || new Set(modifiers).size !== modifiers.length) throw new Error("Invalid key combination")
    const names: Record<string, string> = { enter: "Return", esc: "Escape", escape: "Escape", backspace: "BackSpace", space: "space", arrowleft: "Left", arrowright: "Right", arrowup: "Up", arrowdown: "Down", ctrl: "Control_L", control: "Control_L", alt: "Alt_L", shift: "Shift_L", super: "Super_L", meta: "Super_L" }
    const named = names[key.toLowerCase()] ?? key
    return [...modifiers.flatMap(value => ["-M", value]), "-P", named, "-p", named, ...modifiers.reverse().flatMap(value => ["-m", value])]
}
