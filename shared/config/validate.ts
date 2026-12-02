/* Validate declared settings before merging defaults; authored top-level extension data stays intact. */
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value))
const choices: Record<string, string[]> = {
    "seo.entity": ["Person", "Organization"], "seo.status_bar": ["default", "black", "black-translucent"],
    "seo.lastmod": ["attr", "build", "none"], "seo.robots.ai_bots": ["allow", "disallow"],
}
export function validate_config_input(input: Record<string, unknown>, defaults: Record<string, any>): void {
    const check = (value: unknown, expected: any, path: string): void => {
        function fail(description: string): never { throw new Error(`config.${path} ${description}`) }
        if (path === "servers") return // Node settings have their own role/deployment validation.
        if (path === "serve") { if (!record(value)) fail("must be an object"); return }
        if (path === "themes") {
            if (value === "all") return
            if (!Array.isArray(value) || value.some(item => typeof item !== "string" || !item) || new Set(value).size !== value.length) fail("must be all or a list of distinct theme names")
            return
        }
        if (path === "languages") {
            if (!record(value) || !Object.keys(value).length) fail("must map language ids to UI dictionaries")
            for (const [id, strings] of Object.entries(value)) {
                if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/.test(id) || !record(strings) || Object.values(strings).some(text => typeof text !== "string")) fail("must map language ids to string dictionaries")
            }
            const keys = new Set(Object.values(value).flatMap(strings => Object.keys(strings as object)))
            const missing = Object.entries(value).flatMap(([id, strings]) => {
                const absent = [...keys].filter(key => !Object.hasOwn(strings as object, key))
                return absent.length ? [`${id}: ${absent.join(", ")}`] : []
            })
            if (missing.length) fail(`has missing UI translations (${missing.join("; ")})`)
            return
        }
        if (["icons", "seo.locales", "slots"].includes(path)) {
            if (!record(value)) fail("must be an object")
            for (const [key, item] of Object.entries(value)) if (path === "slots" ? !Number.isSafeInteger(item) || (item as number) < 0 : typeof item !== "string") fail(`contains an invalid value for ${key}`)
            return
        }
        if (Array.isArray(expected)) { if (!Array.isArray(value) || value.some(item => typeof item !== "string")) fail("must be an array of strings"); return }
        if (record(expected)) {
            if (!record(value)) fail("must be an object")
            for (const [key, item] of Object.entries(value)) {
                if (!Object.hasOwn(expected, key)) { if (!path) continue; fail(`has unknown setting ${key}`) }
                check(item, expected[key], path ? `${path}.${key}` : key)
            }
            return
        }
        if (typeof value !== typeof expected) fail(`must be ${typeof expected}`)
        if (typeof value === "number" && (!Number.isSafeInteger(value) || value < 0)) fail("must be a nonnegative integer")
        if (choices[path] && !choices[path].includes(value as string)) fail(`must be one of ${choices[path].join(", ")}`)
    }
    check(input, defaults, "")
}
