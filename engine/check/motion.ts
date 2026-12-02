/* Static eligibility audit; compositor promotion and actual frame work require a browser trace. */
import postcss, { type Declaration, type Container, type Document } from "postcss"
export type Motion_Category = "compositor candidate" | "layout" | "paint" | "discrete state" | "dynamic/unresolved"
export type Motion_Property = { file: string, line: number, selector: string, kind: "keyframe" | "transition", property: string, value: string, category: Motion_Category }
const composite = new Set(["transform", "opacity", "translate", "scale", "rotate"])
const discrete = new Set(["visibility", "display", "pointer-events", "overflow", "overflow-x", "overflow-y", "scroll-snap-align", "animation-timing-function", "animation-composition"])
const layout = /^(?:width|height|min-|max-|top$|right$|bottom$|left$|inset|margin|padding|gap$|row-gap$|column-gap$|font-|line-height$|letter-spacing$|word-spacing$|border.*width|grid-|flex-|align-|justify-)/
export function motion_category(property: string): Motion_Category {
    if (composite.has(property)) return "compositor candidate"
    if (discrete.has(property)) return "discrete state"
    if (["all", "inherit", "initial", "unset", "revert", "revert-layer"].includes(property) || property.startsWith("--") || /^(?:var|env)\(/.test(property)) return "dynamic/unresolved"
    return layout.test(property) ? "layout" : "paint"
}
function keyframes(declaration: Declaration): string | undefined {
    let parent: Container | Document | undefined = declaration.parent
    while (parent) {
        if (parent.type === "atrule" && /(?:^|-)keyframes$/i.test((parent as postcss.AtRule).name)) return (parent as postcss.AtRule).params
        parent = parent.parent
    }
}
const time = /^-?(?:\d*\.)?\d+(?:ms|s)$/i
const timing = /^(?:ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end|normal|allow-discrete|(?:cubic-bezier|steps|linear)\()/
export function motion_report(files: ReadonlyMap<string, string | Uint8Array>): Motion_Property[] {
    const rows: Motion_Property[] = []
    for (const [file, value] of [...files].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
        if (!file.endsWith(".css")) continue
        const root = postcss.parse(typeof value === "string" ? value : new TextDecoder().decode(value))
        root.walkDecls(declaration => {
            const name = keyframes(declaration), selector = name ? `@keyframes ${name} / ${(declaration.parent as postcss.Rule).selector}` : (declaration.parent as postcss.Rule).selector ?? "(inherited rule)"
            const add = (property: string, kind: Motion_Property["kind"], instant = false) => rows.push({ file, line: declaration.source?.start?.line ?? 0, selector, kind, property, value: declaration.value, category: instant ? "discrete state" : motion_category(property) })
            if (name) { add(declaration.prop, "keyframe"); return }
            if (/^(?:-\w+-)?transition-property$/.test(declaration.prop)) {
                const duration = declaration.parent?.nodes?.find(node => node.type === "decl" && node.prop === "transition-duration") as Declaration | undefined
                const instant = Boolean(duration && postcss.list.comma(duration.value).every(value => time.test(value) && parseFloat(value) === 0))
                for (const property of postcss.list.comma(declaration.value)) if (property !== "none") add(property, "transition", instant)
            } else if (/^(?:-\w+-)?transition$/.test(declaration.prop)) {
                for (const item of postcss.list.comma(declaration.value)) {
                    const tokens = postcss.list.space(item)
                    if (tokens.length === 1 && tokens[0] === "none") continue
                    const property = tokens.find(token => !time.test(token) && !timing.test(token)) ?? "all"
                    const duration = tokens.find(token => time.test(token))
                    if (property !== "none") add(property, "transition", Boolean(duration && parseFloat(duration) === 0))
                }
            } else if (declaration.prop === "transition-duration" && !declaration.parent?.nodes?.some(node => node.type === "decl" && /^(?:transition|transition-property)$/.test(node.prop))) add("all", "transition", postcss.list.comma(declaration.value).every(value => time.test(value) && parseFloat(value) === 0))
        })
    }
    return rows
}
