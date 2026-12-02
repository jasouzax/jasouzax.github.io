/* Authoring vocabulary for <event>. */
import type { Tag_Rule } from "../rule.ts"

export const event_rule: Tag_Rule = {
    attrs: ["id", "name", "date", "sub", "icon", "info", "note", "image", "type", "skill", "stack", "featured", "lang", "resume", "description"],
    required: ["id","name","date"],
    children: ["event"],
    bools: ["featured"],
}
