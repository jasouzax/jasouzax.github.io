/* Native controls share the authored UI dictionaries with every other desk menu. */
import { text } from "../index.ts"
export function native_text(key: string, values: Record<string, string | number> = {}): string {
    return text(`native_${key}`).replace(/\{([a-z_]+)\}/g, (match, name) => Object.hasOwn(values, name) ? String(values[name]) : match)
}
