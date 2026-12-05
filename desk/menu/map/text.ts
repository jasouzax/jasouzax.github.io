/** Inert text runs; the editor never persists or renders arbitrary HTML. */
export type Text_Run = { text: string, bold?: boolean, italic?: boolean, underline?: boolean }
export const alignments = ["nw", "n", "ne", "w", "c", "e", "sw", "s", "se"] as const
export type Text_Alignment = typeof alignments[number]
export function valid_runs(value: unknown, text: string): value is Text_Run[] {
    return Array.isArray(value) && value.length <= 4000 && value.every(run => run && typeof run.text === "string" && ["bold", "italic", "underline"].every(key => run[key] === undefined || typeof run[key] === "boolean")) && value.map(run => run.text).join("") === text
}
export function merge_runs(runs: Text_Run[]): Text_Run[] {
    const result: Text_Run[] = []
    for (const run of runs) {
        if (!run.text) continue
        const last = result.at(-1)
        if (last && !!last.bold === !!run.bold && !!last.italic === !!run.italic && !!last.underline === !!run.underline) last.text += run.text
        else result.push({ text: run.text, ...(run.bold ? { bold: true } : {}), ...(run.italic ? { italic: true } : {}), ...(run.underline ? { underline: true } : {}) })
    }
    return result
}
export function paint_text(host: HTMLElement, value: { text: string, runs?: Text_Run[] }): void {
    host.replaceChildren()
    for (const run of value.runs || [{ text: value.text }]) {
        const span = document.createElement("span"); span.textContent = run.text
        if (run.bold) span.style.fontWeight = "bold"
        if (run.italic) span.style.fontStyle = "italic"
        if (run.underline) span.style.textDecoration = "underline"
        host.append(span)
    }
}
export function read_text(host: HTMLElement): Text_Run[] {
    const runs: Text_Run[] = []
    const add = (text: string, marks: Omit<Text_Run, "text">) => { if (text) runs.push({ text, ...marks }) }
    const walk = (node: Node, marks: Omit<Text_Run, "text">) => {
        if (node.nodeType === 3) { add(node.textContent || "", marks); return }
        if (node.nodeType !== 1) return
        const element = node as HTMLElement, tag = element.tagName
        if (tag === "BR") { add("\n", marks); return }
        const next = { ...marks }
        if (tag === "B" || tag === "STRONG") next.bold = true
        if (tag === "I" || tag === "EM") next.italic = true
        if (tag === "U") next.underline = true
        if (element.style.fontWeight) next.bold = element.style.fontWeight === "bold" || Number(element.style.fontWeight) >= 600
        if (element.style.fontStyle) next.italic = element.style.fontStyle === "italic"
        if (element.style.textDecorationLine || element.style.textDecoration) next.underline = (element.style.textDecorationLine || element.style.textDecoration).includes("underline")
        const block = tag === "DIV" || tag === "P"
        if (block && runs.length && !runs.at(-1)!.text.endsWith("\n")) add("\n", marks)
        if (block && element.childNodes.length === 1 && element.firstChild?.nodeName === "BR") return
        for (const child of element.childNodes) walk(child, next)
    }
    if (!(host.childNodes.length === 1 && host.firstChild?.nodeName === "BR")) for (const child of host.childNodes) walk(child, {})
    return merge_runs(runs)
}
export function text_alignment(host: HTMLElement, alignment: Text_Alignment = "nw"): void {
    host.style.justifyContent = alignment.startsWith("n") ? "flex-start" : alignment.startsWith("s") ? "flex-end" : "center"
    host.style.textAlign = alignment.endsWith("w") ? "left" : alignment.endsWith("e") ? "right" : "center"
}
