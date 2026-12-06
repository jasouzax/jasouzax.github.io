/* Authoring vocabulary for <hero>. */
import { hero_html } from "../hero_body.ts"
import type { Tag_Rule } from "../rule.ts"

export const hero_rule: Tag_Rule = {
    attrs: ["name","tab","tags","info"],
    required: [],
    children: ["item","action", ...hero_html],
}
