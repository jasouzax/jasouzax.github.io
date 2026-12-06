/* The hero body accepts inert reading markup, preserving mixed text order without raw HTML. */
export const hero_html = new Set("p br hr b strong i em u s del mark small sub sup code pre kbd samp h2 h3 h4 h5 h6 ul ol li blockquote a span abbr time".split(" "))
export const hero_attributes = (tag: string): string[] => ["title", "lang", "dir", ...(tag === "a" ? ["href"] : []), ...(tag === "time" ? ["datetime"] : [])]
export function safe_hero_link(value: string): boolean {
    return !/[\u0000-\u0020\u007f\\]/.test(value) && !value.startsWith("//") && (!/^[a-z][a-z\d+.-]*:/i.test(value) || /^(https?:|mailto:|tel:)/i.test(value))
}
